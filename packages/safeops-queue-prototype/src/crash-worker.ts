// Child process for the crash test: takes one job, announces it, and never finishes (the parent kills it).
import { Worker, createPostgresBackend } from 'bullmq'

const [name, url] = process.argv.slice(2)
new Worker(
  name!,
  async () => {
    console.log('JOB_STARTED')
    await new Promise(() => undefined)
  },
  { connection: url!, lockDuration: 1500 },
  createPostgresBackend,
)
