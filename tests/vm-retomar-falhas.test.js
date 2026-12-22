'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'vm-retomar-falhas.sh'), 'utf8');

function runRetomar(originalCommand) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'retomar-'));
  // node falso: só imprime os argumentos que receberia na VM.
  const fakeNode = path.join(temp, 'node-falso');
  fs.writeFileSync(fakeNode, '#!/bin/bash\necho "NODE $@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(temp, 'retomar.sh'), source.replace(/\r/g, ''));
  const env = { ...process.env, APP_DIR: temp, NODE_BIN: fakeNode };
  if (originalCommand !== undefined) { env.SSH_ORIGINAL_COMMAND = originalCommand; }
  else { delete env.SSH_ORIGINAL_COMMAND; }
  return spawnSync('bash', ['retomar.sh'], { cwd: temp, encoding: 'utf8', timeout: 10000, env });
}

describe('vm-retomar-falhas.sh', () => {
  it('prévia chama a recuperação sem --apply, com motivo fixo', () => {
    const r = runRetomar('modelo_indisponivel previa 10');

    expect(r.status).toBe(0);
    expect(r.stdout).toContain('retomada: categoria=modelo_indisponivel modo=previa max=10');
    expect(r.stdout).toContain('scripts/recover-failed-jobs.js --retomar=modelo_indisponivel');
    expect(r.stdout).toContain('--max=10');
    expect(r.stdout).not.toContain('--apply');
  });

  it('aceita a categoria legada da degradação de 19-20/12/2026', () => {
    const r = runRetomar('modelo_indisponivel_legado previa 10');

    expect(r.status).toBe(0);
    expect(r.stdout).toContain('--retomar=modelo_indisponivel_legado');
    expect(r.stdout).not.toContain('--apply');
  });

  it('aplicar repassa --apply', () => {
    const r = runRetomar('provider_erro aplicar 50');

    expect(r.status).toBe(0);
    expect(r.stdout).toContain('--retomar=provider_erro');
    expect(r.stdout).toContain('--apply');
  });

  it('recusa categoria fora da lista, modo inválido e teto acima do limite', () => {
    expect(runRetomar('outro aplicar 10').status).toBe(2);
    expect(runRetomar('modelo_indisponivel apagar 10').status).toBe(2);
    expect(runRetomar('modelo_indisponivel aplicar 51').status).toBe(2);
    expect(runRetomar('modelo_indisponivel aplicar 0').status).toBe(2);
    expect(runRetomar('modelo_indisponivel aplicar 10; rm -rf /').status).toBe(2);
    expect(runRetomar(undefined).status).toBe(2);
  });
});
