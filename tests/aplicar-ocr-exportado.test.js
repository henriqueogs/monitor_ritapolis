'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { createFilePolicy } = require('../src/pipeline/file-policy');

const URL_PDF = 'https://official.example/loa.pdf';
const TEXTO_OCR = 'Lei Orcamentaria Anual '.repeat(20);

function rodarScript({ db, doc, flags }) {
  const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-')), 'ocr.json');
  fs.writeFileSync(arquivo, JSON.stringify([{ url_pdf: URL_PDF, texto: TEXTO_OCR, paginas: 3 }]));
  const saveDocumento = jest.fn();
  const argv = process.argv;
  process.argv = ['node', 'aplicar-ocr-exportado.js', arquivo, ...flags];
  jest.isolateModules(() => {
    jest.doMock('../src/db/setup', () => ({ setupDatabase: jest.fn() }));
    jest.doMock('../src/db', () => ({ db, getDocumentoById: () => doc, saveDocumento }));
    require('../scripts/aplicar-ocr-exportado');
  });
  process.argv = argv;
  return saveDocumento;
}

describe('aplicar-ocr-exportado', () => {
  let db;
  let policy;

  beforeEach(() => {
    jest.spyOn(process, 'loadEnvFile').mockReturnValue(true);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE documentos (id INTEGER PRIMARY KEY, url_pdf TEXT)');
    db.prepare('INSERT INTO documentos VALUES (1, ?)').run(URL_PDF);
    policy = createFilePolicy(db);
    policy.record(URL_PDF, new Error('maxContentLength size of 52428800 exceeded'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    db.close();
  });

  const docSemTexto = () => ({ id: 1, url_pdf: URL_PDF, status_coleta: 'erro_pdf' });

  it('apaga o aviso de arquivo grande quando o texto OCR é aplicado', () => {
    // Act
    const saveDocumento = rodarScript({ db, doc: docSemTexto(), flags: ['--apply'] });

    // Assert
    expect(saveDocumento).toHaveBeenCalledTimes(1);
    expect(policy.isOversizedReview(URL_PDF)).toBe(false);
  });

  it('mantém o aviso no dry-run', () => {
    const saveDocumento = rodarScript({ db, doc: docSemTexto(), flags: [] });

    expect(saveDocumento).not.toHaveBeenCalled();
    expect(policy.isOversizedReview(URL_PDF)).toBe(true);
  });
});
