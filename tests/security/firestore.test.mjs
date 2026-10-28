import { before, after, beforeEach, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch } from 'firebase/firestore';

let env;
const perfil = (uid, papel = 'aluno', extra = {}) => ({
  uid, email: `${uid}@${papel === 'professor' ? 'educar' : 'estudante'}.rs.gov.br`,
  perfil: papel, ativo: true, bloqueado: false, ...extra
});
const banco = uid => env.authenticatedContext(uid, { email_verified: true }).firestore();
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-biblioteca-permissoes',
    firestore: { rules: await readFile(new URL('../../firestore.rules', import.meta.url), 'utf8') }
  });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const dados = {
      'usuarios/aluno': perfil('aluno'),
      'usuarios/outro': perfil('outro'),
      'usuarios/professor': perfil('professor', 'professor'),
      'usuarios/aluno-bloqueado': perfil('aluno-bloqueado', 'aluno', { bloqueado: true }),
      'usuarios/professor-bloqueado': perfil('professor-bloqueado', 'professor', { bloqueado: true }),
      'usuarios/aluno-inativo': perfil('aluno-inativo', 'aluno', { ativo: false }),
      'usuarios/professor-inativo': perfil('professor-inativo', 'professor', { ativo: false }),
      'acervo/livro': { titulo: 'Livro', quantidade: 3 },
      'reservas/reserva': { usuarioId: 'aluno', status: 'PENDENTE', professorId: null },
      'emprestimos/emprestimo': { usuarioId: 'aluno', status: 'ATIVO', visivelAluno: true },
      'notificacoes/notificacao': { usuarioId: 'aluno', lida: false },
      'logs/log': { acao: 'teste' },
      'configuracoes/geral': { limite: 3 }
    };
    for (const uid of ['aluno-bloqueado', 'professor-bloqueado', 'aluno-inativo', 'professor-inativo']) {
      dados[`reservas/${uid}`] = { usuarioId: uid, status: 'PENDENTE', professorId: null };
      dados[`emprestimos/${uid}`] = { usuarioId: uid, visivelAluno: true };
      dados[`notificacoes/${uid}`] = { usuarioId: uid, lida: false };
    }
    await Promise.all(Object.entries(dados).map(([path, data]) => setDoc(doc(db, path), data)));
  });
});

test('sem autenticação não acessa dados ou cria perfis', async () => {
  const db = env.unauthenticatedContext().firestore();
  for (const path of ['usuarios/aluno', 'acervo/livro', 'reservas/reserva', 'emprestimos/emprestimo', 'notificacoes/notificacao', 'logs/log', 'configuracoes/geral']) {
    await assertFails(getDoc(doc(db, path)));
  }
  await assertFails(setDoc(doc(db, 'usuarios/novo'), perfil('novo')));
});

test('aluno lê seus dados, mas não dados de outro aluno ou lista de usuários', async () => {
  const db = banco('aluno');
  for (const path of ['usuarios/aluno', 'acervo/livro', 'reservas/reserva', 'emprestimos/emprestimo', 'notificacoes/notificacao']) {
    await assertSucceeds(getDoc(doc(db, path)));
  }
  await assertFails(getDoc(doc(db, 'usuarios/outro')));
  await assertFails(getDocs(collection(db, 'usuarios')));
  const outro = banco('outro');
  for (const path of ['reservas/reserva', 'emprestimos/emprestimo', 'notificacoes/notificacao']) {
    await assertFails(getDoc(doc(outro, path)));
  }
});

test('aluno não altera acervo, empréstimos, permissões ou aprova reservas', async () => {
  const db = banco('aluno');
  await assertFails(updateDoc(doc(db, 'acervo/livro'), { quantidade: 999 }));
  await assertFails(setDoc(doc(db, 'emprestimos/novo'), { usuarioId: 'aluno' }));
  await assertFails(updateDoc(doc(db, 'emprestimos/emprestimo'), { status: 'DEVOLVIDO' }));
  await assertFails(updateDoc(doc(db, 'reservas/reserva'), { status: 'APROVADA' }));
  await assertFails(updateDoc(doc(db, 'usuarios/aluno'), { perfil: 'professor' }));
  await assertFails(updateDoc(doc(db, 'usuarios/aluno'), { bloqueado: true }));
  await assertFails(updateDoc(doc(db, 'usuarios/outro'), { ativo: false }));
  await assertFails(setDoc(doc(db, 'logs/novo'), { acao: 'teste' }));
  await assertFails(updateDoc(doc(db, 'configuracoes/geral'), { limite: 99 }));
});

test('aluno reserva e cancela somente em seu nome', async () => {
  const db = banco('aluno');
  await assertFails(setDoc(doc(db, 'reservas/nova'), { usuarioId: 'aluno', status: 'PENDENTE', professorId: null }));
  await assertFails(setDoc(doc(db, 'reservas/forjada'), { usuarioId: 'outro', status: 'PENDENTE', professorId: null }));
  await assertFails(updateDoc(doc(banco('outro'), 'reservas/reserva'), { status: 'CANCELADA' }));
  await assertFails(updateDoc(doc(db, 'reservas/reserva'), { status: 'CANCELADA' }));
});

test('professor ativo gerencia acervo, empréstimos, reservas e bloqueia usuários', async () => {
  const db = banco('professor');
  await assertSucceeds(getDocs(collection(db, 'usuarios')));
  await assertSucceeds(updateDoc(doc(db, 'acervo/livro'), { quantidade: 4 }));
  await assertSucceeds(setDoc(doc(db, 'emprestimos/novo'), { usuarioId: 'aluno' }));
  await assertSucceeds(updateDoc(doc(db, 'reservas/reserva'), { status: 'APROVADA' }));
  await assertSucceeds(updateDoc(doc(db, 'usuarios/aluno'), { bloqueado: true }));
  await assertFails(getDoc(doc(banco('aluno'), 'acervo/livro')));
  await assertFails(updateDoc(doc(db, 'usuarios/outro'), { perfil: 'professor' }));
});

for (const uid of ['aluno-bloqueado', 'professor-bloqueado', 'aluno-inativo', 'professor-inativo']) {
  test(`${uid} só pode consultar seu próprio perfil, sem acessar ou alterar dados`, async () => {
    const db = banco(uid);
    await assertSucceeds(getDoc(doc(db, `usuarios/${uid}`)));
    for (const path of ['usuarios/outro', 'acervo/livro', 'reservas/reserva', 'emprestimos/emprestimo', 'notificacoes/notificacao', 'logs/log', 'configuracoes/geral']) {
      await assertFails(getDoc(doc(db, path)));
    }
    for (const colecao of ['reservas', 'emprestimos', 'notificacoes']) {
      await assertFails(getDoc(doc(db, `${colecao}/${uid}`)));
    }
    await assertFails(updateDoc(doc(db, `reservas/${uid}`), { status: 'CANCELADA' }));
    await assertFails(updateDoc(doc(db, `emprestimos/${uid}`), { visivelAluno: false }));
    await assertFails(updateDoc(doc(db, `notificacoes/${uid}`), { lida: true }));
    await assertFails(deleteDoc(doc(db, `notificacoes/${uid}`)));
    await assertFails(updateDoc(doc(db, `usuarios/${uid}`), { nome: 'Novo nome' }));
    await assertFails(getDocs(collection(db, 'usuarios')));
    await assertFails(updateDoc(doc(db, `usuarios/${uid}`), { ativo: true, bloqueado: false }));
    await assertFails(updateDoc(doc(db, 'usuarios/outro'), { ativo: false }));
    await assertFails(updateDoc(doc(db, 'acervo/livro'), { quantidade: 999 }));
    await assertFails(setDoc(doc(db, 'reservas/nova'), { usuarioId: uid, status: 'PENDENTE', professorId: null }));
    await assertFails(setDoc(doc(db, 'emprestimos/novo'), { usuarioId: uid }));
    await assertFails(deleteDoc(doc(db, 'emprestimos/emprestimo')));
    await assertFails(updateDoc(doc(db, 'reservas/reserva'), { status: 'APROVADA' }));
    await assertFails(setDoc(doc(db, 'notificacoes/nova'), { usuarioId: uid }));
    await assertFails(setDoc(doc(db, 'logs/novo'), { acao: 'teste' }));
    await assertFails(updateDoc(doc(db, 'configuracoes/geral'), { limite: 99 }));
  });
}

test('cadastro continua aberto por domínio, sem verificação externa de e-mail', async () => {
  for (const papel of ['aluno', 'professor']) {
    const dados = perfil(`novo-${papel}`, papel);
    const db = env.authenticatedContext(dados.uid, { email: dados.email, email_verified: false }).firestore();
    await assertSucceeds(setDoc(doc(db, `usuarios/${dados.uid}`), dados));
  }
  const dados = perfil('forjado');
  const db = env.authenticatedContext(dados.uid, { email: dados.email }).firestore();
  await assertFails(setDoc(doc(db, 'usuarios/forjado'), { ...dados, perfil: 'professor' }));
  await assertFails(setDoc(doc(db, 'usuarios/outra-pessoa'), { ...dados, uid: 'outra-pessoa' }));
});


test('desativação afeta sessão existente e pode ser revertida por professor ativo', async () => {
  const aluno = banco('aluno');
  const professor = banco('professor');
  await assertSucceeds(getDoc(doc(aluno, 'acervo/livro')));
  await assertSucceeds(updateDoc(doc(professor, 'usuarios/aluno'), { ativo: false }));
  await assertFails(getDoc(doc(aluno, 'acervo/livro')));
  await assertFails(updateDoc(doc(aluno, 'usuarios/aluno'), { ativo: true }));
  await assertSucceeds(updateDoc(doc(professor, 'usuarios/aluno'), { ativo: true }));
  await assertSucceeds(getDoc(doc(aluno, 'acervo/livro')));
});


for (const uid of ['aluno', 'professor']) {
  test(`${uid} não verificado não pode operar mesmo com perfil ativo`, async () => {
    const db = env.authenticatedContext(uid, { email_verified: false }).firestore();
    await assertSucceeds(getDoc(doc(db, `usuarios/${uid}`)));
    await assertFails(getDoc(doc(db, 'acervo/livro')));
    await assertFails(getDoc(doc(db, 'reservas/reserva')));
    await assertFails(getDoc(doc(db, 'emprestimos/emprestimo')));
    await assertFails(getDoc(doc(db, 'notificacoes/notificacao')));
    await assertFails(getDocs(collection(db, 'usuarios')));
    await assertFails(setDoc(doc(db, 'reservas/nao-confirmada'), { usuarioId: uid, status: 'PENDENTE', professorId: null }));
    await assertFails(setDoc(doc(db, 'emprestimos/nao-confirmado'), { usuarioId: uid }));
    await assertFails(setDoc(doc(db, 'acervo/nao-confirmado'), { titulo: 'Livro' }));
    await assertFails(updateDoc(doc(db, `usuarios/${uid}`), { nome: 'Novo nome' }));
    await assertFails(updateDoc(doc(db, 'usuarios/outro'), { ativo: false }));
    await assertFails(updateDoc(doc(db, 'reservas/reserva'), { status: 'APROVADA' }));
    await assertFails(deleteDoc(doc(db, 'emprestimos/emprestimo')));
  });
}

test('confirmação libera operações com token atualizado e não libera contas bloqueadas', async () => {
  const pendente = env.authenticatedContext('aluno', { email_verified: false }).firestore();
  await assertFails(getDoc(doc(pendente, 'acervo/livro')));
  const confirmado = banco('aluno');
  await assertSucceeds(getDoc(doc(confirmado, 'acervo/livro')));
  await assertFails(setDoc(doc(confirmado, 'reservas/confirmada'), { usuarioId: 'aluno', status: 'PENDENTE', professorId: null }));
  await assertFails(getDoc(doc(banco('aluno-bloqueado'), 'acervo/livro')));
});


const capa = (uid = 'professor') => ({ livroId: 'livro', imagem: 'https://capas.test/livro.jpg', atualizadoPor: uid, atualizadoEm: serverTimestamp() });

test('somente professor ativo e verificado pode salvar capa; aluno pode consultar', async () => {
  const professor = banco('professor');
  await assertSucceeds(setDoc(doc(professor, 'capasLivros/livro'), capa()));
  await assertSucceeds(getDoc(doc(banco('aluno'), 'capasLivros/livro')));
  await assertSucceeds(updateDoc(doc(professor, 'capasLivros/livro'), { imagem: 'data:image/jpeg;base64,YWJjZA==', atualizadoEm: serverTimestamp() }));
  await assertFails(setDoc(doc(banco('aluno'), 'capasLivros/livro'), capa('aluno')));
  for (const uid of ['professor-bloqueado', 'professor-inativo']) {
    await assertFails(setDoc(doc(banco(uid), 'capasLivros/livro'), capa(uid)));
    await assertFails(getDoc(doc(banco(uid), 'capasLivros/livro')));
  }
  const naoVerificado = env.authenticatedContext('professor', { email_verified: false }).firestore();
  await assertFails(setDoc(doc(naoVerificado, 'capasLivros/livro'), capa()));
  await assertFails(getDoc(doc(naoVerificado, 'capasLivros/livro')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'capasLivros/livro')));
});

test('capa exige imagem segura, tamanho limitado e autoria correta sem outros campos', async () => {
  const db = banco('professor');
  for (const imagem of ['javascript:alert(1)', 'data:image/svg+xml;base64,YWJjZA==', 'http://capas.test/a.jpg', 'data:image/jpeg;base64,' + 'A'.repeat(240000)]) {
    await assertFails(setDoc(doc(db, 'capasLivros/livro'), { ...capa(), imagem }));
  }
  await assertFails(setDoc(doc(db, 'capasLivros/livro'), { ...capa(), quantidadeTotal: 99 }));
  await assertFails(setDoc(doc(db, 'capasLivros/livro'), { ...capa(), atualizadoPor: 'outro' }));
  await assertFails(setDoc(doc(db, 'capasLivros/livro'), { ...capa(), livroId: 'outro-livro' }));
});


async function estoqueReservavel() {
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'acervo/fisico'), {
    supabaseId: 1, ativo: true, titulo: 'Livro', quantidadeTotal: 2,
    quantidadeDisponivel: 2, quantidadeReservada: 0, quantidadeEmprestada: 0, status: 'disponivel'
  }));
}
function pedidoAtomico(db, id, { uid = 'aluno', quantidade = 1, extra = {}, trava = true, estoque = true } = {}) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'reservas', id), { usuarioId: uid, livroId: 'fisico', supabaseId: 1,
    professorId: null, status: 'PENDENTE', dataSolicitacao: serverTimestamp() });
  if (trava) batch.set(doc(db, 'reservasAtivas', `${uid}_fisico`), { usuarioId: uid, livroId: 'fisico', reservaId: id });
  if (estoque) batch.update(doc(db, 'acervo/fisico'), { quantidadeDisponivel: 2 - quantidade,
    quantidadeReservada: quantidade, ultimaReservaId: id, atualizadoEm: serverTimestamp(),
    status: quantidade < 2 ? 'disponivel' : 'indisponivel', ...extra });
  return batch.commit();
}

test('reserva exige estoque e trava na mesma operação e não permite falsificar quantidades', async () => {
  await estoqueReservavel(); const db = banco('aluno');
  await assertFails(pedidoAtomico(db, 'sem-trava', { trava: false }));
  await assertFails(pedidoAtomico(db, 'sem-estoque', { estoque: false }));
  await assertFails(pedidoAtomico(db, 'duas-copias', { quantidade: 2 }));
  await assertFails(pedidoAtomico(db, 'forjada', { uid: 'outro' }));
  await assertFails(pedidoAtomico(db, 'total-forjado', { extra: { quantidadeTotal: 999 } }));
  await assertFails(pedidoAtomico(db, 'emprestado-forjado', { extra: { quantidadeEmprestada: 99 } }));
  await assertSucceeds(pedidoAtomico(db, 'correta'));
  await assertFails(pedidoAtomico(db, 'duplicada'));
  await assertFails(updateDoc(doc(db, 'acervo/fisico'), { quantidadeDisponivel: 0, quantidadeReservada: 2 }));
  await assertFails(deleteDoc(doc(db, 'reservasAtivas/aluno_fisico')));
  await assertFails(getDoc(doc(banco('outro'), 'reservasAtivas/aluno_fisico')));
});

test('livro explicitamente inativo continua impedindo reserva e reativação pelo aluno', async () => {
  await estoqueReservavel();
  await env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), 'acervo/fisico'), { ativo: false }));
  const db = banco('aluno');
  await assertFails(pedidoAtomico(db, 'inativo'));
  await assertFails(pedidoAtomico(db, 'reativacao', { extra: { ativo: true } }));
});

test('cancelamento exige devolver exatamente um exemplar e não pode ser repetido', async () => {
  await estoqueReservavel(); const db = banco('aluno'); await pedidoAtomico(db, 'correta');
  await assertFails(updateDoc(doc(db, 'reservas/correta'), { status: 'CANCELADA' }));
  const cancelar = () => {
    const batch = writeBatch(db);
    batch.update(doc(db, 'reservas/correta'), { status: 'CANCELADA' });
    batch.update(doc(db, 'acervo/fisico'), { quantidadeDisponivel: 2, quantidadeReservada: 0,
      ultimaReservaId: 'correta', status: 'disponivel', atualizadoEm: serverTimestamp() });
    batch.delete(doc(db, 'reservasAtivas/aluno_fisico')); return batch.commit();
  };
  await assertSucceeds(cancelar()); await assertFails(cancelar());
});
