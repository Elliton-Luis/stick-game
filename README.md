# Stick Chaos

Jogo de luta multiplayer online em 2D inspirado em *Stick Fight: The Game*, direto no navegador, sem cadastro ou instalação.

## Tecnologias
- **TypeScript**
- **HTML5 Canvas** (renderização responsiva + stickmans articulados + efeitos)
- **Matter.js** (física, gravidade, colisões e ragdolls)
- **Socket.IO** (multiplayer autoritativo 60 Hz / sincronização 30 Hz)
- **Node.js + Express** (servidor único + hospedagem do frontend compilado)

## Controles
| Tecla | Ação |
| --- | --- |
| `A` / `D` | Movimentação |
| `W` (ou `Espaço`) | Pular |
| `S` | Abaixar |
| `Mouse` | Mirar |
| `Clique esquerdo` | Socar ou disparar |
| `Clique direito` | Defender |
| `E` | Pegar arma |
| `Q` | Arremessar arma |

## Como rodar localmente

```bash
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Servidor (Express + Socket.IO): `http://localhost:3000`
- Health check: `http://localhost:3000/health`

## Build de produção e testes

```bash
npm test
npm run build
npm start
```

## Deploy no Render
O projeto já inclui [`render.yaml`](render.yaml) configurado com:
- **Build Command**: `npm ci && npm run build`
- **Start Command**: `npm start`
- **Health Check Path**: `/health`
- Escuta em `0.0.0.0` usando a variável `PORT`.
