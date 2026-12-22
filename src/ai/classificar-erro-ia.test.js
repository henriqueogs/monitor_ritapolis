'use strict';
const { classifyAiError } = require('./classificar-erro-ia');

describe('classificar-erro-ia', () => {
  describe('classifyAiError', () => {
    it('separa timeout de limite do provedor', () => {
      expect(classifyAiError('Request timed out after 120000ms')).toBe('timeout');
      expect(classifyAiError('429 Too Many Requests')).toBe('limite_provider');
    });

    it('reconhece modelo aposentado e erro de rede', () => {
      expect(classifyAiError('410 model reached its end of life')).toBe('modelo_indisponivel');
      expect(classifyAiError('fetch failed: ECONNRESET')).toBe('rede');
    });

    it('reconhece função NVIDIA degradada ou sem acesso na conta', () => {
      // 19-20/12/2026: nemotron-3-ultra hospedado respondeu assim e tudo
      // caía em "outro", escondendo que o problema era o modelo.
      expect(
        classifyAiError("400 Function id '948fe171': DEGRADED function cannot be invoked")
      ).toBe('modelo_indisponivel');
      expect(classifyAiError('503 no JetStream ack within 5000 ms')).toBe(
        'modelo_indisponivel'
      );
      expect(
        classifyAiError("404 Function 'f2a67874': Not found for account 'abc'")
      ).toBe('modelo_indisponivel');
      expect(classifyAiError('NVIDIA_API_KEY nao configurada no .env')).toBe('credencial');
    });

    it('separa provedor fora do ar de resposta ilegível', () => {
      expect(classifyAiError('503 status code (no body)')).toBe('provider_erro');
      expect(classifyAiError('502 Bad Gateway')).toBe('provider_erro');
      expect(classifyAiError('Internal Server Error')).toBe('provider_erro');
      // 19-20/12/2026: a SDK escondeu o corpo do DEGRADED da NVIDIA atrás deste
      // texto e 94 tarefas ficaram em "outro", fora de qualquer retomada.
      expect(classifyAiError('400 status code (no body)')).toBe('provider_erro');
      expect(classifyAiError('400 Bad Request: prompt invalido')).not.toBe('provider_erro');
      expect(classifyAiError('Unexpected token < in JSON at position 0')).toBe(
        'resposta_invalida'
      );
      expect(classifyAiError('resposta vazia do modelo')).toBe('resposta_invalida');
    });

    it('devolve sem_erro para vazio e outro para o desconhecido', () => {
      expect(classifyAiError('')).toBe('sem_erro');
      expect(classifyAiError('algo inesperado')).toBe('outro');
    });

    it('PNCP público bloqueado não é falha da chave do provedor de IA', () => {
      expect(classifyAiError('PNCP HTTP 403; PNCP HTTP 403')).toBe('fonte_bloqueada');
      expect(classifyAiError('401 Unauthorized')).toBe('credencial');
      expect(classifyAiError('403 API key forbidden')).toBe('credencial');
    });

    it('carrega sem config/.env (o diagnóstico da VM roda fora do app)', () => {
      const fonte = require('fs').readFileSync(require.resolve('./classificar-erro-ia'), 'utf8');
      expect(fonte).not.toMatch(/require\(/);
    });
  });
});
