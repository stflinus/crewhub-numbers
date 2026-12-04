const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../shared')];

// pdf-lib's ES build imports tslib in a way Metro cannot interop. The published
// ESM bundle inlines those helpers and still exports the real AcroForm API.
const pdfLibEsm = path.resolve(__dirname, 'node_modules/pdf-lib/dist/pdf-lib.esm.js');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'pdf-lib') return { type: 'sourceFile', filePath: pdfLibEsm };
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
