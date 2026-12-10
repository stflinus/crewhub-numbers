import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const numbersLibRoot = path.resolve(import.meta.dirname, '../lib');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@crewhub/lib/')) {
      const relative = specifier.slice('@crewhub/lib/'.length);
      const target = pathToFileURL(path.join(numbersLibRoot, relative)).href;
      return nextResolve(target, context);
    }
    const parent = context.parentURL ?? '';
    if (
      !parent.includes('/node_modules/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !specifier.endsWith('.ts') &&
      !specifier.endsWith('.js') &&
      !specifier.endsWith('.mjs')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
