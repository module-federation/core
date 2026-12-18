import { ArgsType, HookBase } from './hookBase';

export type { ArgsType, Callback } from './hookBase';
export { HookBase } from './hookBase';

export class SyncHook<T, K> extends HookBase<T, K> {
  emit(...data: ArgsType<T>): void | K | Promise<any> {
    let result;
    if (this.listeners.size > 0) {
      // eslint-disable-next-line prefer-spread
      this.listeners.forEach((fn) => {
        const nextResult = fn(...data);
        if (nextResult !== undefined) {
          result = nextResult;
        }
      });
    }
    return result;
  }
}
