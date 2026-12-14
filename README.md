# Lista de desejos

Site simples pra um casal juntar links de presentes que quer ganhar.

## Rodar

```bash
npm start
```

Abre em http://localhost:3000. Na mesma rede Wi-Fi, a outra pessoa acessa pelo IP da máquina (ex.: http://192.168.10.51:3000).

Sem dependências: só Node 20+. Dados ficam em `data/db.json`.

## Como funciona

- Cada pessoa escolhe o nome na primeira visita (fica salvo no navegador).
- "Minha lista": cola o link, clica em Buscar dados (tenta puxar nome, foto e preço da loja), ajusta e adiciona.
- Na lista do outro: "Vou dar este" reserva o presente. O dono da lista não vê a reserva.
- "Ganhei!" move o item pra aba "Já ganhos".
- Atualiza sozinho quando o outro mexe (Server-Sent Events).
