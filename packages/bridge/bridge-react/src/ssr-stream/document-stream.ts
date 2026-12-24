import { Parser } from 'htmlparser2';
import { utf8ByteLength } from './utf8';

const rawText = new Set(['script', 'style', 'title', 'textarea']);
const maxBufferedBytes = 3 * 1024 * 1024;

/** Preserve original markup and let the incremental tokenizer distinguish real
 * end tags from text, comments, attributes and raw script content. */
export function createDocumentPieceWriter(
  session: {
    getBootstrap(): string;
    createHostIsolator(): (html: string) => string;
  },
  write: (chunk: string) => Promise<void>,
  releaseShell: () => void,
) {
  let buffer = '';
  let offset = 0;
  let bootstrap = false;
  let bodyClosed = false;
  let raw: string | undefined;
  let pending: string[] = [];
  const isolate = session.createHostIsolator();

  const take = (end: number) => {
    const size = end - offset;
    if (size <= 0) return '';
    const piece = buffer.slice(0, size);
    offset = end;
    buffer = buffer.slice(size);
    return piece;
  };
  const emit = (end: number) => {
    if (bodyClosed || raw) return;
    const piece = take(end);
    if (piece) pending.push(piece);
  };
  const insertBootstrap = () => {
    if (!bootstrap) {
      bootstrap = true;
      pending.push(session.getBootstrap());
    }
  };
  const parser = new Parser(
    {
      onopentag(name, _attributes, implied) {
        if (implied || bodyClosed) return;
        if (rawText.has(name)) {
          emit(parser.startIndex);
          raw = name;
        } else emit(parser.endIndex + 1);
      },
      onclosetag(name, implied) {
        if (implied || bodyClosed) return;
        if (name === raw) {
          raw = undefined;
          const part = take(parser.endIndex + 1);
          pending.push(name === 'script' ? isolate(part) : part);
          return;
        }
        if (name === 'head' || name === 'body') {
          emit(parser.startIndex);
          insertBootstrap();
          if (name === 'body') {
            bodyClosed = true;
            return;
          }
        }
        emit(parser.endIndex + 1);
      },
      ontext() {
        emit(parser.endIndex + 1);
      },
      oncomment() {
        emit(parser.endIndex + 1);
      },
      onprocessinginstruction() {
        emit(parser.endIndex + 1);
      },
    },
    { decodeEntities: false },
  );

  const flush = async () => {
    const pieces = pending;
    pending = [];
    if (pieces.length) await write(pieces.join(''));
    if (bodyClosed) releaseShell();
  };
  const accept = (text: string) => {
    buffer += text;
    if (!bodyClosed) parser.write(text);
    if (utf8ByteLength(buffer) > maxBufferedBytes)
      throw Error('Bridge document buffer exceeds limit');
  };
  return {
    async write(text: string) {
      accept(text);
      await flush();
    },
    async end(text: string) {
      accept(text);
      if (!bodyClosed) {
        parser.end();
        if (raw) throw Error('Incomplete raw text in Bridge document');
        emit(offset + buffer.length);
        insertBootstrap();
      }
      await flush();
      releaseShell();
    },
    async closeDocument() {
      if (buffer) await write(buffer);
      buffer = '';
    },
  };
}
