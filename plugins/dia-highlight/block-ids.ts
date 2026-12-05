let lastBlockId = 0

/** A new id for a fence or document sent to the tokenizer worker, unique in this window. */
export const nextBlockId = (): number => {
  lastBlockId += 1
  return lastBlockId
}
