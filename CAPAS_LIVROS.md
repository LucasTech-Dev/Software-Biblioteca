# Capas do catálogo

As páginas Acervo e Busca mostram primeiro a capa salva. Quando nenhuma capa confiável é encontrada, usam a imagem padrão local `assets/images/livro-sem-capa.png`, indicada pelo responsável da biblioteca: https://simpleset.leitura.com.br/capas/9786500417555.jpg. A imagem padrão não é gravada como capa verdadeira do livro. Quando ela falta ou falha, tentam a capa por ISBN e consultam os metadados da Open Library e da BrasilAPI. A busca por título e autor exige correspondência normalizada de ambos; resultados ambíguos não são escolhidos automaticamente. Uma capa encontrada pelo nome da obra pode pertencer a outra edição, conforme indicado na imagem.

A consulta acontece nos livros da página atual e não bloqueia a navegação. Resultados ficam em cache no navegador por sete dias; ausência confirmada fica em cache por uma hora. Falhas de conexão não são gravadas como ausência. As buscas bibliográficas são enfileiradas, sem varrer o catálogo inteiro em massa. Capas automáticas não modificam título, autor, ISBN, estoque ou o banco de dados.

## Adicionar ou trocar uma capa

1. Entre como professor com e-mail confirmado.
2. Abra os detalhes do livro em Acervo ou Busca.
3. Expanda **Adicionar ou trocar capa**.
4. Selecione uma imagem JPG, PNG ou WebP de até 5 MB, ou informe um endereço HTTPS direto da imagem.
5. Confira a prévia e clique em **Salvar capa**.

As imagens de arquivo são reduzidas no navegador para JPEG de até 360 × 540 pixels, preservando a proporção, antes de enviar. O documento salvo tem até 240 mil caracteres de imagem, abaixo do limite de um documento Firestore. A capa personalizada prevalece sobre as fontes automáticas.

Os documentos ficam em `capasLivros/{idDoLivro}`, separados de `acervo`. Apenas professores ativos, não bloqueados e com e-mail confirmado podem gravar; alunos ativos e verificados podem consultar. Não é necessário liberar UPDATE no catálogo Supabase.

## Publicar as regras

Antes de salvar capas em produção, publique o arquivo `firestore.rules` atualizado pelo console Firebase ou execute, autenticado na conta do projeto:

```sh
npx firebase deploy --only firestore:rules --project biblioteca-riachuelo
```

O deploy do site no Cloudflare não publica as regras Firebase.

## Verificação

- `npm test`: seleção de capas, correspondência, cache e preservação dos metadados.
- `npm run test:permissions`: regras reais no emulador, incluindo capas.
- `CHROME_PATH=/caminho/do/chrome node --test tests/browser/bookCovers.test.mjs`: capas e envio manual com serviços simulados.

Fontes: [busca Open Library](https://openlibrary.org/dev/docs/api/search), [API de capas](https://openlibrary.org/dev/docs/api/covers), [BrasilAPI ISBN](https://brasilapi.com.br/docs#tag/ISBN).
