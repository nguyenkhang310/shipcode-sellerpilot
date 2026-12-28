// The real catalogs and formatters, loaded without React for component tests.
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript');

const loaded = {};
function load(name) {
  if (loaded[name]) return loaded[name];
  const source = fs.readFileSync(path.join(__dirname, '../src/i18n', name + '.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = loaded[name] = {};
  new Function('exports', 'require', outputText)(exports, id => load(id.replace('./', '')));
  return exports;
}
const languages = load('languages'), translate = load('translate');
const { en } = load('en'), { zh } = load('zh'), { hk } = load('hk');

function i18n(language = 'vi') {
  const text = (message, values) => translate.translateText(language, message, values);
  return { language, setLanguage() {}, ...translate.createFormatters(language), t: text, tr: text };
}
const vietnamese = i18n();
module.exports = { languages, translate, en, zh, hk, i18n, useI18n: () => vietnamese };
