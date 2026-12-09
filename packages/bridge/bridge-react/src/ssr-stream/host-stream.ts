import { createHTMLFramer } from './frames.server';
import { utf8ByteLength } from './utf8';

/** Synchronous Host shell + HTML fragment splitter backing Node and Web streams. */
export function createHostPieceSplitter(
  marker: string,
  maxFrameBytes = 3 * 1024 * 1024,
  onPiece: (piece: string) => void = () => {},
  byteLength: (text: string) => number = utf8ByteLength,
) {
  if (!marker) throw Error('Host did not provide its SSR shell marker');
  let shell = false;
  let buffer = '';
  let bufferBytes = 0;
  let searchFrom = 0;
  const fragments = createHTMLFramer<string>(
    { maxFrameBytes },
    onPiece,
    byteLength,
  );

  const matchShell = (ending: boolean): boolean => {
    const index = buffer.indexOf(marker, searchFrom);
    if (index < 0) {
      searchFrom = Math.max(0, buffer.length - marker.length + 1);
      if (bufferBytes > maxFrameBytes) throw Error('Host shell exceeds limit');
      return false;
    }
    const end = index + marker.length;
    const initial = buffer.slice(0, end);
    if (byteLength(initial) > maxFrameBytes)
      throw Error('Host shell exceeds limit');
    onPiece(initial);
    const rest = buffer.slice(end);
    buffer = '';
    bufferBytes = 0;
    shell = true;
    if (ending) fragments.end(rest);
    else fragments.write(rest);
    return true;
  };

  return {
    write(text: string) {
      if (!text) return;
      if (!shell) {
        buffer += text;
        bufferBytes += byteLength(text);
        matchShell(false);
      } else {
        fragments.write(text);
      }
    },
    end(tail = '') {
      if (!shell) {
        if (tail) {
          buffer += tail;
          bufferBytes += byteLength(tail);
          if (matchShell(true)) return;
        }
        throw Error('Missing Bridge shell marker');
      }
      fragments.end(tail);
    },
  };
}
