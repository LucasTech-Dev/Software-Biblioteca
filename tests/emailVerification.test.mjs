import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { destinoPerfilLogin } from '../script/loginAccess.js';

async function abrirVerificacao(config = {}) {
  const elementos = new Map();
  const callbacks = new Map();
  const chamadas = [];
  const elemento = id => {
    if (!elementos.has(id)) elementos.set(id, {
      textContent: '', disabled: false,
      addEventListener: (_event, fn) => callbacks.set(id, fn)
    });
    return elementos.get(id);
  };
  const user = {
    uid: 'aluno', email: 'aluno@estudante.rs.gov.br', emailVerified: false,
    getIdToken: async force => { chamadas.push(['token', force]); }
  };
  const auth = { currentUser: user };
  const window = { location: { replace: destino => chamadas.push(['destino', destino]) }, addEventListener() {} };
  const context = vm.createContext({
    console, window, Date, document: { hidden: false, getElementById: elemento },
    setInterval: () => 1, clearInterval() {}
  });
  const imports = {
    auth, db: {}, destinoPerfilLogin,
    onAuthStateChanged: (_auth, fn) => fn(user),
    reload: async () => { chamadas.push(['reload']); },
    sendEmailVerification: async () => {
      chamadas.push(['enviar']);
      if (config.erroEnvio) throw { code: config.erroEnvio };
    },
    signOut: async () => { chamadas.push(['sair']); auth.currentUser = null; },
    doc: () => ({}),
    getDocFromServer: async () => {
      chamadas.push(['servidor']);
      return { exists: () => true, data: () => config.perfil ?? { perfil: 'aluno', ativo: true, bloqueado: false } };
    }
  };
  const module = new vm.SourceTextModule(await readFile(new URL('../script/verificarEmail.js', import.meta.url), 'utf8'), { context });
  await module.link(() => new vm.SyntheticModule(Object.keys(imports), function () {
    for (const [k, v] of Object.entries(imports)) this.setExport(k, v);
  }, { context }));
  await module.evaluate();
  await new Promise(resolve => setImmediate(resolve));
  return { user, elemento, callbacks, chamadas };
}

test('sem confirmação permanece em espera e exibe endereço cadastrado', async () => {
  const pagina = await abrirVerificacao();
  await pagina.callbacks.get('btn-check-verification')();
  assert.match(pagina.elemento('verification-feedback').textContent, /Aguardando verificação/);
  assert.equal(pagina.elemento('verification-email').textContent, pagina.user.email);
  assert.equal(pagina.chamadas.some(([acao]) => acao === 'destino'), false);
});

test('após confirmar atualiza token e consulta perfil antes de liberar painel', async () => {
  const pagina = await abrirVerificacao();
  pagina.chamadas.length = 0;
  pagina.user.emailVerified = true;
  await pagina.callbacks.get('btn-check-verification')();
  assert.deepEqual(pagina.chamadas, [['reload'], ['token', true], ['servidor'], ['destino', 'indexTelaAluno.html']]);
});

test('confirmar e-mail não libera usuário bloqueado', async () => {
  const pagina = await abrirVerificacao({ perfil: { perfil: 'professor', bloqueado: true } });
  pagina.user.emailVerified = true;
  await pagina.callbacks.get('btn-check-verification')();
  assert.match(pagina.elemento('verification-feedback').textContent, /bloqueado/);
  assert.equal(pagina.chamadas.some(([acao]) => acao === 'destino'), false);
});

test('reenvia confirmação e impede cliques repetidos no período de espera', async () => {
  const pagina = await abrirVerificacao();
  await pagina.callbacks.get('btn-resend-verification')();
  await pagina.callbacks.get('btn-resend-verification')();
  assert.equal(pagina.chamadas.filter(([acao]) => acao === 'enviar').length, 1);
  assert.match(pagina.elemento('verification-feedback').textContent, /E-mail enviado/);
  assert.equal(pagina.elemento('btn-resend-verification').disabled, true);
});

test('falha de envio mantém conta e oferece nova tentativa', async () => {
  const pagina = await abrirVerificacao({ erroEnvio: 'auth/network-request-failed' });
  await pagina.callbacks.get('btn-resend-verification')();
  assert.match(pagina.elemento('verification-feedback').textContent, /Não foi possível enviar/);
  assert.equal(pagina.elemento('btn-resend-verification').disabled, false);
  assert.equal(pagina.chamadas.some(([acao]) => acao === 'sair'), false);
});
