/**
 * The seller's answer to an import's question, and why one is refused
 * (docs/features/imports.md, "Questions").
 */

export type ImportAnswer =
  { answer: 'same_item'; itemId: string } | { answer: 'new_item' } | { answer: 'skip' };

export type AnswerRefusal =
  | 'not_found'
  | 'answered'
  | 'not_a_candidate'
  | 'listed_there'
  /** A "same item" answer came sooner after her last one than a question can be read in. */
  | 'too_fast';

/**
 * The least time between two "same item" answers of an account. A question says in a sentence
 * what choosing an item does and what it does not do, and an answer that comes sooner than
 * that sentence can be read is not taken: fifteen were once given in twenty-five seconds.
 */
export const ANSWER_GAP_SECONDS = 5;

export class AnswerRefusedError extends Error {
  readonly code: AnswerRefusal;

  constructor(code: AnswerRefusal, message: string) {
    super(message);
    this.name = 'AnswerRefusedError';
    this.code = code;
  }
}
