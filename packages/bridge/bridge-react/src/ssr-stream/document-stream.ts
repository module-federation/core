import { utf8ByteLength } from './utf8';

const rawText = new Set([
  'script',
  'style',
  'title',
  'textarea',
  'iframe',
  'xmp',
  'noembed',
  'noframes',
]);
const maxBufferedBytes = 3 * 1024 * 1024;

type ScanState =
  | 'data'
  | 'tag-open'
  | 'end-tag-open'
  | 'tag-name'
  | 'end-tag-name'
  | 'tag-body'
  | 'end-tag-body'
  | 'markup-decl'
  | 'markup-decl-dash'
  | 'comment-start'
  | 'comment-start-dash'
  | 'comment'
  | 'comment-end-dash'
  | 'comment-end'
  | 'comment-end-bang'
  | 'bogus-comment'
  | 'raw-data'
  | 'raw-lt'
  | 'raw-end-name'
  | 'raw-end-body';

type AttrState =
  | 'before-name'
  | 'name'
  | 'after-name'
  | 'before-value'
  | 'value-single'
  | 'value-double'
  | 'value-unquoted'
  | 'self-closing';

function isAsciiAlpha(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isAsciiWhitespace(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0c ||
    code === 0x0d
  );
}

function toAsciiLower(ch: string, code: number): string {
  return code >= 0x41 && code <= 0x5a ? String.fromCharCode(code + 32) : ch;
}

function advanceAttrState(
  state: AttrState,
  ch: string,
  code: number,
): AttrState | 'done' | 'self-closing-done' {
  switch (state) {
    case 'before-name':
      if (ch === '>') return 'done';
      if (ch === '/') return 'self-closing';
      if (isAsciiWhitespace(code)) return 'before-name';
      return 'name';
    case 'self-closing':
      if (ch === '>') return 'self-closing-done';
      if (ch === '/') return 'self-closing';
      if (isAsciiWhitespace(code)) return 'before-name';
      return 'name';
    case 'name':
      if (ch === '>') return 'done';
      if (ch === '=') return 'before-value';
      if (isAsciiWhitespace(code)) return 'after-name';
      if (ch === '/') return 'self-closing';
      return 'name';
    case 'after-name':
      if (ch === '>') return 'done';
      if (ch === '=') return 'before-value';
      if (isAsciiWhitespace(code)) return 'after-name';
      if (ch === '/') return 'self-closing';
      return 'name';
    case 'before-value':
      if (ch === '>') return 'done';
      if (isAsciiWhitespace(code)) return 'before-value';
      if (ch === '"') return 'value-double';
      if (ch === "'") return 'value-single';
      return 'value-unquoted';
    case 'value-double':
      return ch === '"' ? 'before-name' : 'value-double';
    case 'value-single':
      return ch === "'" ? 'before-name' : 'value-single';
    case 'value-unquoted':
      if (ch === '>') return 'done';
      if (isAsciiWhitespace(code)) return 'before-name';
      return 'value-unquoted';
  }
}

/** Preserve original markup with a lightweight incremental HTML scanner that
 * skips comments, quoted attributes and standard rawtext/RCDATA elements
 * without buffering already-emitted content. */
export function createDocumentPieceWriter(
  session: {
    getBootstrap(): string;
    createHostIsolator(): (html: string) => string;
  },
  write: (chunk: string) => Promise<void>,
  releaseShell: () => void,
) {
  let buffer = '';
  let bufferedBytes = 0;
  let offset = 0;
  let cursor = 0;
  let bootstrap = false;
  let tailHeld = false;
  let raw: string | undefined;
  let pending: string[] = [];
  let state: ScanState = 'data';
  let attrState: AttrState = 'before-name';
  let tagStart = 0;
  let tagName = '';
  let rawEndName = '';
  let svgDepth = 0;
  let mathDepth = 0;
  const isolate = session.createHostIsolator();

  const take = (end: number) => {
    const size = end - offset;
    if (size <= 0) return '';
    const piece = buffer.slice(0, size);
    offset = end;
    buffer = buffer.slice(size);
    bufferedBytes = buffer.length
      ? Math.max(0, bufferedBytes - utf8ByteLength(piece))
      : 0;
    return piece;
  };
  const emit = (end: number) => {
    if (tailHeld || raw) return;
    const piece = take(end);
    if (piece) pending.push(piece);
  };
  const insertBootstrap = () => {
    if (!bootstrap) {
      bootstrap = true;
      pending.push(session.getBootstrap());
    }
  };
  const completeOpenTag = (end: number, selfClosing: boolean) => {
    const inForeign = svgDepth > 0 || mathDepth > 0;
    if (tagName === 'svg' && !selfClosing) {
      svgDepth++;
    } else if (tagName === 'math' && !selfClosing) {
      mathDepth++;
    }
    if (rawText.has(tagName) && !(selfClosing && inForeign)) {
      emit(tagStart);
      raw = tagName;
      state = 'raw-data';
    } else {
      emit(end);
      state = 'data';
    }
  };
  const completeCloseTag = (end: number): boolean => {
    if (tagName === 'svg') {
      if (svgDepth > 0) svgDepth--;
      emit(end);
      state = 'data';
      return false;
    }
    if (tagName === 'math') {
      if (mathDepth > 0) mathDepth--;
      emit(end);
      state = 'data';
      return false;
    }
    if (tagName === 'head') {
      emit(tagStart);
      insertBootstrap();
      emit(end);
      state = 'data';
      return false;
    }
    if (tagName === 'body' || tagName === 'html') {
      emit(tagStart);
      insertBootstrap();
      tailHeld = true;
      state = 'data';
      return true;
    }
    emit(end);
    state = 'data';
    return false;
  };
  const completeRawCloseTag = (end: number) => {
    const closedTag = raw!;
    raw = undefined;
    const part = take(end);
    pending.push(closedTag === 'script' ? isolate(part) : part);
    state = 'data';
  };

  const scan = () => {
    const limit = offset + buffer.length;
    while (cursor < limit && !tailHeld) {
      const ch = buffer[cursor - offset];
      const code = ch.charCodeAt(0);
      switch (state) {
        case 'data':
          if (ch === '<') {
            emit(cursor);
            tagStart = cursor;
            state = 'tag-open';
          }
          break;
        case 'tag-open':
          if (isAsciiAlpha(code)) {
            tagName = toAsciiLower(ch, code);
            state = 'tag-name';
          } else if (ch === '/') {
            state = 'end-tag-open';
          } else if (ch === '!') {
            state = 'markup-decl';
          } else if (ch === '?') {
            state = 'bogus-comment';
          } else if (ch === '<') {
            emit(cursor);
            tagStart = cursor;
          } else {
            state = 'data';
          }
          break;
        case 'tag-name':
          if (isAsciiWhitespace(code)) {
            attrState = 'before-name';
            state = 'tag-body';
          } else if (ch === '/') {
            attrState = 'self-closing';
            state = 'tag-body';
          } else if (ch === '>') {
            completeOpenTag(cursor + 1, false);
          } else {
            tagName += toAsciiLower(ch, code);
          }
          break;
        case 'tag-body': {
          const next = advanceAttrState(attrState, ch, code);
          if (next === 'done' || next === 'self-closing-done') {
            completeOpenTag(cursor + 1, next === 'self-closing-done');
          } else {
            attrState = next;
          }
          break;
        }
        case 'end-tag-open':
          if (isAsciiAlpha(code)) {
            tagName = toAsciiLower(ch, code);
            state = 'end-tag-name';
          } else if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          } else {
            state = 'bogus-comment';
          }
          break;
        case 'end-tag-name':
          if (isAsciiWhitespace(code) || ch === '/') {
            attrState = 'before-name';
            state = 'end-tag-body';
          } else if (ch === '>') {
            if (completeCloseTag(cursor + 1)) {
              cursor++;
              return;
            }
          } else {
            tagName += toAsciiLower(ch, code);
          }
          break;
        case 'end-tag-body': {
          const next = advanceAttrState(attrState, ch, code);
          if (next === 'done' || next === 'self-closing-done') {
            if (completeCloseTag(cursor + 1)) {
              cursor++;
              return;
            }
          } else {
            attrState = next;
          }
          break;
        }
        case 'markup-decl':
          if (ch === '-') {
            state = 'markup-decl-dash';
          } else if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          } else {
            state = 'bogus-comment';
          }
          break;
        case 'markup-decl-dash':
          if (ch === '-') {
            state = 'comment-start';
          } else if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          } else {
            state = 'bogus-comment';
          }
          break;
        case 'comment-start':
          if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          } else if (ch === '-') {
            state = 'comment-start-dash';
          } else {
            state = 'comment';
          }
          break;
        case 'comment-start-dash':
          if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          } else if (ch === '-') {
            state = 'comment-end';
          } else {
            state = 'comment';
          }
          break;
        case 'comment':
          if (ch === '-') state = 'comment-end-dash';
          break;
        case 'comment-end-dash':
          if (ch === '-') state = 'comment-end';
          else state = 'comment';
          break;
        case 'comment-end':
          if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          } else if (ch === '!') {
            state = 'comment-end-bang';
          } else if (ch !== '-') {
            state = 'comment';
          }
          break;
        case 'comment-end-bang':
          if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          } else if (ch === '-') {
            state = 'comment-end-dash';
          } else {
            state = 'comment';
          }
          break;
        case 'bogus-comment':
          if (ch === '>') {
            emit(cursor + 1);
            state = 'data';
          }
          break;
        case 'raw-data':
          if (ch === '<') state = 'raw-lt';
          break;
        case 'raw-lt':
          if (ch === '/') {
            rawEndName = '';
            state = 'raw-end-name';
          } else if (ch !== '<') {
            state = 'raw-data';
          }
          break;
        case 'raw-end-name':
          if (isAsciiAlpha(code)) {
            rawEndName += toAsciiLower(ch, code);
            if (rawEndName.length > raw!.length || !raw!.startsWith(rawEndName))
              state = 'raw-data';
          } else if (
            rawEndName === raw &&
            (isAsciiWhitespace(code) || ch === '/')
          ) {
            attrState = 'before-name';
            state = 'raw-end-body';
          } else if (rawEndName === raw && ch === '>') {
            completeRawCloseTag(cursor + 1);
          } else if (ch === '<') {
            state = 'raw-lt';
          } else {
            state = 'raw-data';
          }
          break;
        case 'raw-end-body': {
          const next = advanceAttrState(attrState, ch, code);
          if (next === 'done' || next === 'self-closing-done') {
            completeRawCloseTag(cursor + 1);
          } else {
            attrState = next;
          }
          break;
        }
      }
      cursor++;
    }
    if (!tailHeld && state === 'data') {
      emit(cursor);
    }
  };

  const flush = async () => {
    const pieces = pending;
    pending = [];
    if (pieces.length) await write(pieces.join(''));
    if (tailHeld) releaseShell();
  };
  const accept = (text: string) => {
    if (text.length) {
      const hadTrailingHighSurrogate =
        buffer.length > 0 &&
        buffer.charCodeAt(buffer.length - 1) >= 0xd800 &&
        buffer.charCodeAt(buffer.length - 1) <= 0xdbff;
      const hasLeadingLowSurrogate =
        text.charCodeAt(0) >= 0xdc00 && text.charCodeAt(0) <= 0xdfff;
      buffer += text;
      bufferedBytes +=
        utf8ByteLength(text) -
        (hadTrailingHighSurrogate && hasLeadingLowSurrogate ? 2 : 0);
      if (!tailHeld) scan();
    }
    if (bufferedBytes > maxBufferedBytes)
      throw Error('Bridge document buffer exceeds limit');
  };
  return {
    async write(text: string) {
      accept(text);
      await flush();
    },
    async end(text: string) {
      accept(text);
      if (!tailHeld) {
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
      bufferedBytes = 0;
    },
  };
}
