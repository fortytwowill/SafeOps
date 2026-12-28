export const FROZEN_RECORD_ERROR = 'This record is locked or closed. Reopen it to make changes.'

/** A flow step tried to change a record that was locked or closed in the meantime. */
export class FrozenRecordError extends Error {
  constructor() {
    super(FROZEN_RECORD_ERROR)
  }
}
