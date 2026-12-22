# Lista de desejos

Site para um casal juntar links de presentes que quer ganhar. Cada um entra com o próprio login, cola links na sua lista e reserva em segredo o que vai dar pro outro.

Roda na Vercel (página + API) com Supabase (login e banco Postgres).

## Como funciona

- Login com e-mail e senha (Supabase Auth). Só os e-mails em `ALLOWED_EMAILS` acessam.
- **Minha lista**: cola o link, clica em **Buscar dados** (tenta puxar nome, foto e preço da loja), ajusta e adiciona.
- **Botão "Quero este"**: para lojas que bloqueiam a leitura (Zara, OLX), arraste o botão do formulário para a barra de favoritos e clique nele na página do produto. A lista abre preenchida para conferir.
- **Lista do outro**: **Vou dar este** reserva o presente. O dono da lista não recebe essa informação da API.
- **Ganhei!** move o item pra aba **Já ganhos**.
- **Perfil**, ao lado de **Sair**, muda o e-mail e a senha, sempre pedindo a senha atual. O e-mail só troca depois da confirmação pelos links enviados.
- Quem esqueceu a senha pede um link por e-mail, no login ou no Perfil, e escolhe a nova sem informar a atual.
- Quem troca de e-mail pelo Perfil continua com acesso sem mexer em `ALLOWED_EMAILS`. O e-mail original precisa continuar na lista: tirar ele de lá corta o acesso.
- A página atualiza sozinha a cada 15 segundos e quando você volta pra aba.

## Configurar o Supabase

1. Crie um projeto em https://supabase.com.
2. Em **SQL Editor**, rode o conteúdo de [`supabase/schema.sql`](supabase/schema.sql).
3. Em **Project Settings > API**, copie `Project URL`, a chave `anon public` e a chave `service_role`.
4. Em **Authentication > URL Configuration**, coloque a URL da Vercel (ex.: `https://lista-de-desejos.vercel.app`) em **Site URL**. É pra lá que o e-mail de confirmação manda.
5. Depois que vocês dois criarem conta, desligue novos cadastros em **Authentication > Sign In / Providers > Allow new users to sign up**.

As tabelas ficam com RLS ligado e sem políticas: o navegador não lê o banco direto, só a API (com a chave `service_role`) lê.

## Publicar na Vercel

1. Em https://vercel.com, **Add New > Project** e importe este repositório do GitHub.
2. Em **Environment Variables**, cadastre:

| Variável | Valor |
| --- | --- |
| `SUPABASE_URL` | Project URL do Supabase |
| `SUPABASE_ANON_KEY` | chave `anon public` |
| `SUPABASE_SERVICE_ROLE_KEY` | chave `service_role` (secreta) |
| `ALLOWED_EMAILS` | e-mails de vocês dois, separados por vírgula |

3. **Deploy**. Cada `git push` na `main` publica de novo.

## Rodar local

Precisa de Node 22.9+.

```bash
cp .env.example .env
npm install
npm run dev
```

Preencha o `.env` com os mesmos valores da Vercel e abra http://localhost:3000.
