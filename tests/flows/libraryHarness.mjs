import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as firestore from 'firebase/firestore';

// O SDK nativo rejeita objetos simples de outro contexto VM. Converte somente
// esses objetos na fronteira do teste, preservando Timestamp e FieldValue.
function paraObjetoNativo(value) {
  if (Array.isArray(value)) return Array.from(value, paraObjetoNativo);
  if (value && Object.getPrototypeOf(value)?.constructor?.name === 'Object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, paraObjetoNativo(v)]));
  }
  return value;
}
const sdk = {
  ...firestore,
  where: (field, op, value) => firestore.where(field, op, paraObjetoNativo(value)),
  runTransaction: (db, callback) => firestore.runTransaction(db, tx => callback({
    get: ref => tx.get(ref),
    set: (ref, data) => tx.set(ref, paraObjetoNativo(data)),
    update: (ref, data) => tx.update(ref, paraObjetoNativo(data)),
    delete: ref => tx.delete(ref)
  })),
  addDoc: (ref, data) => firestore.addDoc(ref, paraObjetoNativo(data)),
  setDoc: (ref, data, ...args) => firestore.setDoc(ref, paraObjetoNativo(data), ...args),
  updateDoc: (ref, data) => firestore.updateDoc(ref, paraObjetoNativo(data)),
  arrayUnion: (...args) => firestore.arrayUnion(...args.map(paraObjetoNativo)),
  arrayRemove: (...args) => firestore.arrayRemove(...args.map(paraObjetoNativo))
};

// Os serviços de domínio são reais; somente o catálogo externo e a sessão são
// simulados. Todas as operações Firestore passam pelo emulador e pelas regras.
export async function criarSimulacao(env) {
  const catalogo = [];
  const errors = [];
  const operacoes = [];
  const sdkAuditado = { ...sdk };
  for (const method of ['addDoc', 'setDoc', 'updateDoc', 'deleteDoc']) {
    sdkAuditado[method] = async (ref, ...args) => {
      try {
        const resultado = await sdk[method](ref, ...args);
        operacoes.push({ operacao: method, caminho: ref.path, ok: true });
        return resultado;
      } catch (error) {
        operacoes.push({ operacao: method, caminho: ref.path, ok: false, erro: error.code || error.message });
        throw error;
      }
    };
  }
  const users = {
    professor: { uid: 'professor', email: 'professor@educar.rs.gov.br', emailVerified: true, async getIdToken() { return 'token-simulado'; } },
    aluno: { uid: 'aluno', email: 'aluno@estudante.rs.gov.br', emailVerified: true, async getIdToken() { return 'token-simulado'; } }
  };
  const auth = { currentUser: users.professor };
  let db = env.authenticatedContext('professor', { email: users.professor.email, email_verified: true }).firestore();
  const context = vm.createContext({
    Date, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    console: { log() {}, warn() {}, error: (...args) => errors.push(args.map(v => v?.code || v?.message || String(v)).join(' ')) },
    fetch() { throw new Error('Rede externa bloqueada na simulação.'); }
  });
  const cache = new Map();
  const root = new URL('../../', import.meta.url);
  let dbModule;
  const supabase = {
    async rpc(nome, { p_livro_id, p_quantidade, p_versao }) {
      if (nome !== 'biblioteca_salvar_quantidade') throw new Error('RPC desconhecida');
      if (auth.currentUser?.uid !== 'professor') return { error: new Error('Apenas professores') };
      if (supabase.falharQuantidade) return { error: new Error('Supabase indisponível') };
      if (supabase.rpcQuantidadeAusente) return { error: { code: 'PGRST202', message: 'Função ausente' } };
      if (p_quantidade === null) return { error: { code: '22023', message: 'Quantidade inválida' } };
      const livro = catalogo.find(l => String(l.id) === p_livro_id);
      if (p_versao < livro.quantidade_versao) return { error: new Error('Versão antiga') };
      livro.quantidade = p_quantidade; livro.quantidade_versao = p_versao;
      return { data: { quantidade: p_quantidade, versao: p_versao }, error: null };
    },
    from(table) {
    if (table !== 'livros') throw new Error(`Tabela não simulada: ${table}`);
    let filtros = [], inserts;
    const matches = () => catalogo.filter(row => filtros.every(([key, value]) => row[key] === value));
    const data = () => {
      if (inserts) {
        const rows = inserts.map(payload => ({ quantidade: 1, quantidade_versao: 0, ...payload, id: catalogo.length + 1 }));
        catalogo.push(...rows); inserts = null; return rows;
      }
      return matches();
    };
    const q = {
      select() { return q; }, order() { return q; },
      eq(key, value) { filtros.push([key, value]); return q; },
      insert(rows) { inserts = rows; return q; },
      async single() { return { data: data()[0] || null, error: null }; },
      async maybeSingle() { return { data: data()[0] || null, error: null }; },
      async range(a, b) { return { data: data().slice(a, b + 1), error: null }; },
      then(resolve, reject) { return Promise.resolve({ data: data(), error: null }).then(resolve, reject); }
    };
    return q;
  } };
  function synthetic(identifier, values) {
    return new vm.SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context, identifier });
  }
  async function getModule(identifier) {
    if (cache.has(identifier)) return cache.get(identifier);
    let module;
    if (identifier.startsWith('https://www.gstatic.com/') && identifier.endsWith('/firebase-firestore.js')) {
      module = synthetic(identifier, sdkAuditado);
    } else if (identifier.startsWith('https://www.gstatic.com/') && identifier.endsWith('/firebase-auth.js')) {
      module = synthetic(identifier, { updatePassword: async user => { user.senhaAlterada = true; }, reload: async () => {}, signOut: async () => { auth.currentUser = null; } });
    } else if (identifier === new URL('firebase/firestore.js', root).href) {
      module = dbModule = synthetic(identifier, { db });
    } else if (identifier === new URL('firebase/auth.js', root).href) {
      module = synthetic(identifier, { auth });
    } else if (identifier === new URL('firebase/supabase.js', root).href) {
      module = synthetic(identifier, { supabase });
    } else {
      if (!identifier.startsWith(root.href) || identifier.endsWith('/config.js')) throw new Error(`Importação externa não autorizada: ${identifier}`);
      module = new vm.SourceTextModule(await readFile(new URL(identifier), 'utf8'), {
        context, identifier,
        importModuleDynamically: async (spec, parent) => {
          const child = await load(new URL(spec, parent.identifier).href);
          return child;
        }
      });
    }
    cache.set(identifier, module);
    return module;
  }
  async function load(identifier) {
    const module = await getModule(identifier);
    if (module.status === 'unlinked') await module.link((spec, parent) => getModule(new URL(spec, parent.identifier).href));
    if (module.status === 'linked') await module.evaluate();
    return module;
  }
  const importar = async path => (await load(new URL(path, root).href)).namespace;
  const { BookRegistration } = await importar('script/bookRegistration.js');
  const LivroService = (await importar('firebase/services/LivroService.js')).default;
  const SupabaseLivroService = (await importar('firebase/services/SupabaseLivroService.js')).default;
  const ReservaService = (await importar('firebase/services/ReservaService.js')).default;
  const EmprestimoService = (await importar('firebase/services/EmprestimoService.js')).default;
  const { exigirProfessorVerificado } = await importar('firebase/verifiedAccess.js');
  return {
    catalogo, errors, operacoes, LivroService, ReservaService, EmprestimoService,
    falharSincronizacaoQuantidade(value) { supabase.falharQuantidade = value; },
    removerRpcQuantidade(value) { supabase.rpcQuantidadeAusente = value; },
    importarServico: nome => importar(`firebase/services/${nome}.js`),
    entrar(uid) {
      auth.currentUser = users[uid];
      db = env.authenticatedContext(uid, { email: users[uid].email, email_verified: true }).firestore();
      dbModule.setExport('db', db);
    },
    async cadastrar(quantidade = 2) {
      const fluxo = new BookRegistration({ catalogo: SupabaseLivroService, acervo: LivroService,
        autorizar: exigirProfessorVerificado, enriquecimento: { async buscar() { return { candidatos: [], avisos: [] }; } } });
      await fluxo.buscar({ titulo: 'Livro de Validação do Fluxo', autor: 'Autor Simulado', isbn: '9788535902778' });
      fluxo.confirmarPrevia(); fluxo.quantidade = quantidade;
      return fluxo.salvar();
    },
    async estado() {
      const result = {};
      await env.withSecurityRulesDisabled(async ctx => {
        const database = ctx.firestore();
        for (const nome of ['acervo', 'reservas', 'emprestimos', 'notificacoes', 'logs', 'usuarios']) {
          const snap = await firestore.getDocs(firestore.collection(database, nome));
          result[nome] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        }
      });
      return result;
    }
  };
}
