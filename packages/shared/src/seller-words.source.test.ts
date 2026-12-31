/**
 * Every sentence the server sends the seller is held to the word list (docs/features/wording.md),
 * so a new message that says "marketplace", "delist" or `invalid_state_transition` fails here
 * with its file and line. The test reads the source: the message of every error an API route
 * answers with, wherever it is written, and every sentence of the files that word what the
 * seller reads (`WORDING_FILES`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { sellerWordProblems } from './seller-words.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Where the server's source is. */
const SOURCE_ROOTS = ['apps/api/src', 'apps/worker/src', 'packages'];

/**
 * Files whose every sentence is one the seller reads: a card, a task, a question, a line under
 * a listing, a notification. A new file that words what she reads is added here.
 */
const WORDING_FILES = [
  'apps/api/src/client-updates/message.ts',
  'apps/api/src/clients/views.ts',
  'apps/api/src/failed-posts/words.ts',
  'apps/api/src/imports/views.ts',
  'apps/api/src/item-words.ts',
  'apps/api/src/listings/views.ts',
  'apps/api/src/sync/sync.ts',
  'apps/api/src/tasks/views.ts',
  'packages/activity/src/sale.ts',
  'packages/activity/src/words.ts',
  'packages/auto-delist/src/messages.ts',
  'packages/auto-delist/src/results.ts',
  'packages/connections/src/execution.ts',
  'packages/connections/src/health-summary.ts',
  'packages/connections/src/notifications.ts',
  'packages/connections/src/revocation.ts',
  'packages/connections/src/session-status.ts',
  'packages/connections/src/status-display.ts',
  'packages/batches/src/status.ts',
  'packages/imports/src/question-words.ts',
  'packages/imports/src/summary.ts',
  'packages/operations/src/read-only.ts',
  'packages/operations/src/shop-identity.ts',
  'packages/operations/src/status-display.ts',
  'packages/operations/src/unlinked.ts',
  'packages/pack-check/src/fulfillment.ts',
  'packages/pack-check/src/verdict.ts',
  'packages/today/src/cards.ts',
  'packages/today/src/issues.ts',
  'packages/today/src/morning-summary.ts',
  'packages/today/src/pickup-cards.ts',
  'packages/today/src/pickup-clock.ts',
];

/** Calls whose text is not the seller's: a log line, a fault only a developer reads. */
const NOT_SHOWN = new RegExp(
  [
    String.raw`^(?:sql|assertNever|Error|TypeError|RangeError|invariant)$`,
    String.raw`(?:^|\.)(?:log|logger)\.\w+$`,
    // A query: its table and column names.
    String.raw`\.(?:selectFrom|innerJoin|leftJoin|select|where|whereRef|orderBy|groupBy|on|onRef|updateTable|insertInto|deleteFrom|returning|distinctOn)$`,
  ].join('|'),
);

/** The calls that build an error an API route answers with, and which argument is its words. */
const ERROR_WORDS: Readonly<Record<string, number>> = {
  ApiError: 1,
  validationFailed: 1,
  AnswerRefusedError: 1,
};

/** A filled-in part that would show an internal value as it is stored. */
const INTERNAL_VALUE =
  /^(?:String\()?\w+(?:\??\.\w+)*\??\.(?:kind|status|state|purpose|outcome|marketplace)\)?$/;

interface Sentence {
  file: string;
  line: number;
  text: string;
  /** The filled-in parts of a template, as written. */
  filledIn: string[];
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      return /^(?:node_modules|generated|fake|fakes|fixtures|testing|e2e|eval)$/.test(entry.name)
        ? []
        : sourceFiles(path);
    }
    return entry.name.endsWith('.ts') && !/\.test\.ts$|test-support/.test(entry.name) ? [path] : [];
  });
}

/** The words of a literal, each filled-in part of a template read as a plain word. */
function wordsOf(
  node: ts.Node,
  source: ts.SourceFile,
): { text: string; filledIn: string[] } | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return { text: node.text, filledIn: [] };
  }
  if (ts.isTemplateExpression(node)) {
    return {
      text: node.head.text + node.templateSpans.map((span) => `x${span.literal.text}`).join(''),
      filledIn: node.templateSpans.map((span) => span.expression.getText(source)),
    };
  }
  return null;
}

function calleeName(node: ts.Node, source: ts.SourceFile): string | null {
  if (ts.isCallExpression(node) || ts.isNewExpression(node)) return node.expression.getText(source);
  if (ts.isTaggedTemplateExpression(node)) return node.tag.getText(source);
  return null;
}

/** Whether a literal sits where its text is no one's sentence: a type, an import, a log line. */
function isNotShown(node: ts.Node, source: ts.SourceFile): boolean {
  for (let parent = node.parent; !ts.isSourceFile(parent); parent = parent.parent) {
    if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return true;
    if (ts.isTypeNode(parent)) return true;
    const callee = calleeName(parent, source);
    if (callee !== null && NOT_SHOWN.test(callee)) return true;
  }
  return false;
}

function looksLikeWords(text: string): boolean {
  return /[A-Za-z]{2,} [A-Za-z]{2,}/.test(text) || /^[A-Z][a-z]{3,}(?:\.\.\.)?$/.test(text);
}

/** Every literal under `node`, with a template's own parts looked into as well. */
function literalsUnder(node: ts.Node, source: ts.SourceFile, file: string): Sentence[] {
  const found: Sentence[] = [];
  const visit = (child: ts.Node): void => {
    const words = wordsOf(child, source);
    // A value something is compared with (`mode !== 'api'`) is no one's sentence.
    const compared =
      ts.isBinaryExpression(child.parent) &&
      /^[!=]==?$/.test(child.parent.operatorToken.getText(source));
    if (words !== null && !compared) {
      const { line } = source.getLineAndCharacterOfPosition(child.getStart(source));
      found.push({ file, line: line + 1, ...words });
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

function sentencesOf(file: string): Sentence[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(ROOT, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const everySentence = WORDING_FILES.includes(file);
  const found: Sentence[] = [];
  const visit = (node: ts.Node): void => {
    if (everySentence) {
      const words = wordsOf(node, source);
      if (words !== null && looksLikeWords(words.text) && !isNotShown(node, source)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        found.push({ file, line: line + 1, ...words });
      }
    } else {
      const callee = calleeName(node, source);
      const index = callee === null ? undefined : ERROR_WORDS[callee];
      if (index !== undefined && (ts.isCallExpression(node) || ts.isNewExpression(node))) {
        const words = node.arguments?.[index];
        if (words !== undefined) found.push(...literalsUnder(words, source, file));
      }
      // `notFound('Item')` reads "Listora can't find that item."
      if (callee === 'notFound' && ts.isCallExpression(node)) {
        for (const what of node.arguments.flatMap((argument) =>
          literalsUnder(argument, source, file),
        )) {
          found.push({ ...what, text: `Listora can't find that ${what.text.toLowerCase()}.` });
        }
      }
      // One problem of a refused request: `{ field, message }`.
      if (ts.isObjectLiteralExpression(node)) {
        const named = (name: string) =>
          node.properties.find(
            (property): property is ts.PropertyAssignment =>
              ts.isPropertyAssignment(property) && property.name.getText(source) === name,
          );
        const message = named('message');
        if (named('field') !== undefined && message !== undefined) {
          found.push(...literalsUnder(message.initializer, source, file));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function problemsOf(sentence: Sentence): string[] {
  return [
    ...sellerWordProblems(sentence.text),
    ...sentence.filledIn
      .filter((part) => INTERNAL_VALUE.test(part.replace(/\s+/g, ' ').trim()))
      .map((part) => `fills in the internal value \`${part}\`: say it in words`),
  ];
}

const files = SOURCE_ROOTS.flatMap(sourceFiles);

describe('the words the server sends the seller', () => {
  it('reads the source it is meant to', () => {
    expect(files.length).toBeGreaterThan(300);
    for (const file of WORDING_FILES) expect(files, file).toContain(file);
  });

  it('says nothing the word list rules out', () => {
    const faults = files
      .flatMap(sentencesOf)
      .flatMap((sentence) =>
        problemsOf(sentence).map(
          (problem) =>
            `${relative('.', sentence.file)}:${String(sentence.line)} ${problem}\n    ${JSON.stringify(sentence.text)}`,
        ),
      );
    expect(faults, faults.join('\n')).toEqual([]);
  });
});
