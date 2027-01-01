import { defineConfig, type Plugin } from 'vite';

// A Home widget has its own QDN identifier, and Core resolves only what the
// HTML itself names under it. So everything goes into one index.html.
const oneFile = (): Plugin => ({
  name: 'qpodcasts-widget-one-file',
  enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset')
        throw new Error('The widget page is missing.');
      let html = String(page.source);
      for (const [name, file] of Object.entries(bundle)) {
        if (file === page) continue;
        if (file.type === 'chunk') {
          const code = file.code.replace(/<\/(script)/gi, '<\\/$1');
          html = html.replace(
            /<script type="module"[^>]*><\/script>/,
            () => `<script type="module">${code}</script>`
          );
        } else if (name.endsWith('.css')) {
          html = html.replace(
            /<link rel="stylesheet"[^>]*>/,
            () => `<style>${file.source}</style>`
          );
        } else throw new Error(`The widget cannot carry ${name}.`);
        delete bundle[name];
      }
      // Vite fills this in late; a page that still has it would fail at run time.
      if (html.includes('__VITE_'))
        throw new Error('The widget is not finished.');
      page.source = html;
    },
  },
});

export default defineConfig({
  root: 'widget',
  base: '',
  plugins: [oneFile()],
  build: {
    outDir: '../dist-widget',
    emptyOutDir: true,
    assetsInlineLimit: 100_000,
    modulePreload: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
