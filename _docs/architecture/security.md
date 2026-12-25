# Segurança e Controle de Acesso

[Voltar à arquitetura do DontPad](../ARCHITECTURE.md)

## Escopo

Consolida decisões e práticas de segurança aplicáveis ao editor colaborativo, APIs administrativas e conexões WebSocket.

## Donos

- Time de Desenvolvimento DontPad

## Arquivos-fonte principais

- [Autorização HTTP](../../backend/src/server.ts) e [senhas e handshake](../../backend/src/sync.ts)
- [Controle de acesso do editor](../../frontend/src/composables/useDocumentAccess.ts)

## Áreas cobertas

- proteção por senha de documento;
- senha mestre administrativa;
- autorização de handshake WebSocket;
- cuidados de rendering Markdown/XSS;
- limitações e riscos conhecidos.

## Lock por documento

- senha nunca é armazenada em texto puro;
- cada documento usa `salt` exclusivo;
- hash via `crypto.scryptSync`;
- comparação com `timingSafeEqual`.

## Senha mestre

- A imagem de produção exige `DOCUMENTS_MASTER_PASSWORD` em execução. Em desenvolvimento sem esse valor, as rotas administrativas ficam abertas.
- A senha mestra protege as operações administrativas em `/api/documents*` e permite acesso administrativo em fluxos de bloqueio.

## WebSocket protegido

- para documento lockado, handshake exige `password`;
- senha inválida encerra conexão com `4403`.

## API administrativa

- endpoints exigem header `x-docs-password` válido;
- respostas padronizadas:
  - `400` payload inválido;
  - `403` acesso negado;
  - `500` erro interno.

## Acesso parametrizado por URL

Os dois caminhos de leitura pública respeitam o bloqueio da nota. Uma nota protegida exige a senha do documento.

| Caminho | Resposta com acesso permitido | Senha ausente ou inválida |
| --- | --- | --- |
| SPA em `?view`, `?pdf` ou `?raw` quando tratado pelo cliente | `GET /api/public-document-content` devolve JSON | HTTP 403 com `invalid_password` em JSON |
| Navegação direta em `/<nota>?raw` pelo [Nginx](../../frontend/nginx.conf) | O [backend](../../backend/src/server.ts) devolve HTML mínimo com o conteúdo escapado em `<pre>` | HTTP 403 em HTML |

A consulta pode transportar `password` no acesso à nota e na abertura do WebSocket. Evite registrar URLs completas em proxies e ferramentas de diagnóstico. O Nginx da imagem desativa o log de acesso.

## Rendering e XSS

- evitar injeção direta de HTML não confiável;
- preferir escaping padrão de Vue (`{{ }}`) para conteúdo de usuário;
- revisar pipeline de conversão Markdown/HTML sempre que houver mudança de biblioteca.

## Armazenamento no frontend

- `localStorage` permitido para preferências não sensíveis;
- credenciais/senhas não devem ser persistidas no navegador.

## Limitações conhecidas

- lock metadata local em JSON não é ideal para multi-réplica;
- ausência de rate limiting nativo nas rotas;
- observabilidade de segurança pode evoluir (auditoria/correlação de eventos).

## Quando atualizar

Atualizar este módulo ao alterar:

- estratégia de hash/autorização;
- contratos de autenticação HTTP/WS;
- políticas de armazenamento de credenciais;
- mitigação de XSS/abuso.
