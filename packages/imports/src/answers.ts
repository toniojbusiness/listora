/**
 * The seller's answer to an import's question, and why one is refused
 * (docs/features/imports.md, "Questions").
 */

export type ImportAnswer =
  { answer: 'same_item'; itemId: string } | { answer: 'new_item' } | { answer: 'skip' };

export type AnswerRefusal = 'not_found' | 'answered' | 'not_a_candidate' | 'listed_there';

export class AnswerRefusedError extends Error {
  readonly code: AnswerRefusal;

  constructor(code: AnswerRefusal, message: string) {
    super(message);
    this.name = 'AnswerRefusedError';
    this.code = code;
  }
}
