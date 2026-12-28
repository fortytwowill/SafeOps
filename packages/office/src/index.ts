// LibreOffice + poppler helpers shared by the worker (slides import, document
// version renders, book concatenation) and the web app (draft text extraction
// for the document AI panel). Both binaries ship in the production image;
// locally `brew install --cask libreoffice` + `brew install poppler`.

import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sanitizeDocxInput, sofficeEnv, writeSofficeProfile } from './soffice-isolation'

export const exec = promisify(execFile)

const SOFFICE_CANDIDATES = [
  process.env.SOFFICE_PATH,
  'soffice',
  '/usr/bin/soffice',
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
].filter((p): p is string => !!p)

export async function resolveSoffice(): Promise<string> {
  for (const candidate of SOFFICE_CANDIDATES) {
    if (candidate.includes('/')) {
      try {
        await access(candidate)
        return candidate
      } catch {
        continue
      }
    } else {
      try {
        await exec(candidate, ['--version'], { timeout: 15_000, env: sofficeEnv(tmpdir()) })
        return candidate
      } catch {
        continue
      }
    }
  }
  throw new Error(
    'LibreOffice (soffice) is not installed on the worker — install libreoffice (mac: brew install --cask libreoffice) or set SOFFICE_PATH.',
  )
}

/**
 * Convert one office file with LibreOffice headless. `convertTo` is soffice's
 * --convert-to argument (e.g. 'pdf', 'txt:Text'); returns the converted bytes.
 */
const SOFFICE_ATTEMPTS = 3
const SOFFICE_TIMEOUT_MS = 180_000
const MAX_SOFFICE_OUTPUT_CHARS = 64 * 1024

class SofficeTimeoutError extends Error {}

/**
 * Run the converter in its own process group. `soffice` is a launcher, so a
 * signal to it alone leaves the real converter running after a timeout.
 */
function runSoffice(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-MAX_SOFFICE_OUTPUT_CHARS)
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch {
        // The group already ended.
      }
    }, SOFFICE_TIMEOUT_MS)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      if (timedOut) {
        reject(new SofficeTimeoutError(`timed out after ${SOFFICE_TIMEOUT_MS / 1000} seconds`))
      } else if (code === 0) resolve()
      else reject(new Error(`soffice exited with ${code ?? signal}\n${output}`.trim()))
    })
  })
}

function sofficeErrorDetail(error: unknown): string {
  const err = error as { message?: string; stderr?: string; stdout?: string }
  return [err.message, err.stderr, err.stdout].filter(Boolean).join('\n').trim()
}

export async function sofficeConvert(
  input: Buffer,
  inputName: string,
  convertTo: string,
  options: {
    /** Called when the conversion input lost external links the DOCX declared. */
    onDroppedLinks?: (targets: string[]) => void
  } = {},
): Promise<Buffer> {
  // Force the Word importer for DOCX so LibreOffice cannot sniff another format.
  const isDocx = inputName.toLowerCase().endsWith('.docx')
  let source = input
  if (isDocx) {
    const { docx, dropped } = await sanitizeDocxInput(input)
    source = docx
    if (dropped.length > 0) options.onDroppedLinks?.(dropped)
  }
  const inputFilter = isDocx ? ['--infilter=MS Word 2007 XML'] : []
  const soffice = await resolveSoffice()
  let lastError: unknown
  for (let attempt = 1; attempt <= SOFFICE_ATTEMPTS; attempt++) {
    const workDir = await mkdtemp(join(tmpdir(), 'bhs-office-'))
    try {
      const srcPath = join(workDir, inputName)
      await writeFile(srcPath, source)
      const profileSwitch = await writeSofficeProfile(workDir)
      await runSoffice(
        soffice,
        [
          profileSwitch,
          '--headless',
          ...inputFilter,
          '--convert-to',
          convertTo,
          '--outdir',
          workDir,
          srcPath,
        ],
        sofficeEnv(workDir),
      )
      const outExt = convertTo.split(':')[0]!
      const outPath = srcPath.replace(/\.[^.]+$/, `.${outExt}`)
      try {
        // Read directly: checking access and then reopening creates a needless
        // time-of-check/time-of-use window. The private random work directory is
        // cleaned in finally regardless of whether LibreOffice produced output.
        return await readFile(outPath)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error(`LibreOffice did not produce a .${outExt} from ${inputName}`)
        }
        throw error
      }
    } catch (error) {
      lastError = error
      // The same document would only hold the worker for as long again.
      if (error instanceof SofficeTimeoutError) {
        throw new Error(`LibreOffice convert failed: ${error.message}`)
      }
      if (attempt === SOFFICE_ATTEMPTS) {
        throw new Error(
          `LibreOffice convert failed after ${SOFFICE_ATTEMPTS} attempts: ${sofficeErrorDetail(error)}`,
        )
      }
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {})
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`LibreOffice convert failed: ${sofficeErrorDetail(lastError)}`)
}

/** Concatenate PDFs in order with poppler's pdfunite. */
export async function pdfUnite(pdfs: Buffer[]): Promise<Buffer> {
  if (pdfs.length === 0) throw new Error('pdfUnite needs at least one PDF')
  if (pdfs.length === 1) return pdfs[0]!
  const workDir = await mkdtemp(join(tmpdir(), 'bhs-pdfunite-'))
  try {
    const inputs: string[] = []
    for (let i = 0; i < pdfs.length; i++) {
      const p = join(workDir, `in-${String(i).padStart(4, '0')}.pdf`)
      await writeFile(p, pdfs[i]!)
      inputs.push(p)
    }
    const outPath = join(workDir, 'out.pdf')
    await exec('pdfunite', [...inputs, outPath], { timeout: 180_000 })
    return await readFile(outPath)
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}
export * from './fodt'
export * from './limits'
export * from './pdf-compose'
export * from './xlsx-limits'
