# Sistema de Inventário Informático

> Aplicação web full-stack para gestão centralizada de ativos de TI, com descoberta automática de dispositivos na rede e recolha remota de informação técnica e de logs de máquinas Windows.

![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React_18-61DAFB?logo=react&logoColor=black)
![Material UI](https://img.shields.io/badge/Material_UI-007FFF?logo=mui&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker_Compose-2496ED?logo=docker&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-2EAD33?logo=playwright&logoColor=white)

Projeto desenvolvido em contexto de estágio profissional na área de Sistemas e Redes. Cobriu o ciclo completo: levantamento de requisitos, modelação UML, desenvolvimento do backend e do frontend, testes end-to-end e preparação para deploy com Docker e Nginx.

---

## Índice

- [Funcionalidades](#funcionalidades)
- [Arquitetura](#arquitetura)
- [Stack tecnológica](#stack-tecnológica)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Como executar](#como-executar)
- [Execução com Docker](#execução-com-docker)
- [Autenticação e segurança](#autenticação-e-segurança)
- [Testes end-to-end](#testes-end-to-end)
- [Documentação e modelação](#documentação-e-modelação)
- [Limitações conhecidas](#limitações-conhecidas)
- [O que aprendi](#o-que-aprendi)

---

## Funcionalidades

**Gestão de inventário**
- Dashboard com indicadores (ativos por estado, inventários recentes, atividade).
- CRUD de inventários do tipo **sub-rede** (associados a um CIDR) ou **grupo lógico**.
- CRUD de computadores com localização, utilizador responsável e estado.
- Vista unificada de **registos manuais + dispositivos descobertos por scan**, sem perder a origem de cada um.
- Pesquisa global por texto (nome, hostname, IP, número de série…).
- Exportação do inventário para **Excel**.

**Rede e recolha técnica**
- **Scan de rede** por intervalo CIDR: ping paralelo para encontrar hosts ativos, seguido de resolução de hostname.
- Recolha remota via **WMI/CIM** (WSMan com fallback para DCOM): fabricante, modelo, número de série, SO e MAC.
- Sem duplicados: os dispositivos são identificados por *inventário + IP*, com atualização do estado (ativo/inativo) e da última vez que foram vistos.
- Consulta de **logs de segurança e de RDP** (Windows Event Log) por dispositivo.

**Administração**
- Gestão de utilizadores, perfis (controlo de acesso por perfil) e localizações.
- Auditoria: histórico de ações por conta, guardado em `logs_sistema`.

---

## Arquitetura

```text
┌──────────────┐     HTTP/JSON      ┌───────────────────┐     SQLAlchemy     ┌──────────────┐
│   Frontend   │ ─────────────────▶ │   API FastAPI     │ ─────────────────▶ │  PostgreSQL  │
│ React + MUI  │ ◀───────────────── │ (routes/services) │ ◀───────────────── │              │
└──────────────┘  cookie HttpOnly   └─────────┬─────────┘                    └──────────────┘
        ▲                                     │ PowerShell / CIM
        │ (opcional) Nginx reverse proxy      ▼
                                     ┌───────────────────┐
                                     │ Máquinas Windows  │
                                     │   da rede local   │
                                     └───────────────────┘
```

O backend está organizado em camadas: `routes` (endpoints REST), `schemas` (validação com Pydantic), `models` (ORM), `services` (scan de rede e logs Windows) e `core` (configuração, segurança, sessão, OpenAPI).

O fluxograma completo está em [`docs/pipeline/fluxograma.png`](docs/pipeline/fluxograma.png) e o modelo de dados em [`docs/diagramas/diagrama_ER/`](docs/diagramas/diagrama_ER/).

---

## Stack tecnológica

| Camada | Tecnologias |
| --- | --- |
| **Backend** | Python, FastAPI, Uvicorn, SQLAlchemy 2, Pydantic 2, `pwdlib[argon2]` |
| **Base de dados** | PostgreSQL 16 |
| **Frontend** | React 18, Vite 5, Material UI, Emotion, SheetJS (`xlsx`) |
| **Integração Windows** | PowerShell, CIM/WMI (WSMan + DCOM), Windows Event Log |
| **Testes** | Playwright (E2E) |
| **Infraestrutura** | Docker Compose, Nginx (reverse proxy numa VM Linux) |
| **Modelação** | Visual Paradigm (UML: casos de uso, classes, sequência, atividade, ER) |

---

## Estrutura do repositório

```text
backend/
  app/
    core/          # arranque, configuração, sessão/segurança, OpenAPI
    database/      # ligação SQLAlchemy
    models/        # modelos ORM
    routes/        # endpoints REST
    schemas/       # schemas Pydantic
    services/      # scan de rede e recolha de logs Windows
  .env.example     # modelo de configuração
frontend/
  src/
    components/    # componentes reutilizáveis (tabelas, modais, gráficos)
    pages/         # vistas principais do painel
    domain/        # helpers e labels por domínio
    api.js         # cliente HTTP
  tests/           # testes E2E (Playwright)
scripts/
  redes/           # ferramenta CLI de scan + logs RDP/segurança (exporta para Excel)
  sql/             # scripts SQL auxiliares
  db-backup.ps1    # backup da BD (pg_dump)
  db-restore.ps1   # restauro da BD
docs/              # requisitos, diagramas UML, guias de operação
docker-compose.yml
```

---

## Como executar

### Pré-requisitos

- Python 3.11+
- Node.js 18+ e npm
- PostgreSQL (local ou via Docker)
- Windows, para as funcionalidades de scan WMI e de logs

### 1. Base de dados

```sql
CREATE DATABASE inventario;
```

### 2. Backend

```powershell
cd backend
copy .env.example .env        # ajustar DATABASE_URL e SECRET_KEY
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python -m uvicorn app.core.main:app --reload --host 127.0.0.1 --port 8000
```

### 3. Frontend

```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

| Serviço | URL |
| --- | --- |
| Frontend | http://127.0.0.1:5173 |
| API | http://127.0.0.1:8000 |
| Swagger / OpenAPI | http://127.0.0.1:8000/docs |

No primeiro arranque é criada uma conta de demonstração, `admin` / `inventario123`. A password pode ser definida com `INVENTARIO_ADMIN_PASSWORD` no `.env`.

### Variáveis de ambiente (backend)

| Variável | Descrição |
| --- | --- |
| `DATABASE_URL` | String de ligação ao PostgreSQL |
| `SECRET_KEY` | Segredo da aplicação (obrigatório alterar em produção) |
| `INVENTARIO_APP_ENV` | `development` ou `production` |
| `INVENTARIO_CORS_ORIGINS` | Origens do frontend autorizadas |
| `INVENTARIO_ADMIN_PASSWORD` | Password inicial da conta `admin` (opcional) |
| `SESSION_EXPIRE_MINUTES`, `SESSION_COOKIE_SECURE`, `SESSION_COOKIE_SAMESITE` | Configuração da sessão |

---

## Execução com Docker

O `docker-compose.yml` define três perfis, que podem ser combinados:

| Perfil | Serviço | Finalidade |
| --- | --- | --- |
| `dev-live` | `web-dev` | Frontend Vite com hot reload |
| `docker-api` | `api` | Backend FastAPI em container |
| `bundled-db` | `db` | PostgreSQL 16 em container (porta 5433) |

```powershell
docker compose --profile bundled-db --profile docker-api --profile dev-live up -d --build
```

> O scan de rede usa ping e CIM. Dentro de um container normalmente não chega à LAN, por isso, para o scan, a API deve correr diretamente no Windows.

Para expor a aplicação noutra máquina através de um **reverse proxy Nginx** numa VM Linux, ver [`docs/servidor-proxy-vm-passo-a-passo.txt`](docs/servidor-proxy-vm-passo-a-passo.txt).

---

## Autenticação e segurança

- Sessões guardadas no servidor (tabela `sessoes_utilizador`) e identificadas por um **cookie `HttpOnly`**. Não há tokens em `localStorage`.
- A expiração da sessão renova-se em cada pedido. O logout revoga a sessão no servidor.
- Passwords guardadas com hash **Argon2**.
- Autorização por perfil: as operações administrativas exigem perfil de administrador.
- CORS com uma lista explícita de origens. Em desenvolvimento aceita também redes privadas (RFC 1918) nas portas do Vite.
- As credenciais usadas no scan são passadas ao PowerShell por variáveis de ambiente, nunca na linha de comandos, e não são guardadas.

---

## Testes end-to-end

```powershell
cd frontend
npm run test:e2e            # todos os testes
npm run test:e2e:ui         # modo interativo
```

Há suites para autenticação, inventários, computadores, localizações e utilizadores. A API tem de estar a correr em `http://127.0.0.1:8000`.

---

## Documentação e modelação

| Documento | Conteúdo |
| --- | --- |
| [`docs/estrutura de requisitos do projeto.txt`](docs/estrutura%20de%20requisitos%20do%20projeto.txt) | Requisitos funcionais e não funcionais, MVP |
| [`docs/diagramas/`](docs/diagramas/) | Casos de uso, classes, ER, atividade e 10 diagramas de sequência |
| [`docs/pipeline/fluxograma.png`](docs/pipeline/fluxograma.png) | Fluxo completo da aplicação |
| [`docs/queries_inventario.txt`](docs/queries_inventario.txt) | Queries SQL úteis |
| [`docs/comandos.txt`](docs/comandos.txt) | Guia rápido de comandos |
| [`docs/servidor-proxy-vm-passo-a-passo.txt`](docs/servidor-proxy-vm-passo-a-passo.txt) | Deploy com Nginx numa VM |

---

## Limitações conhecidas

- O schema da base de dados ainda não é gerido por migrações (ex.: Alembic).
- O scan WMI e os logs exigem um ambiente Windows, credenciais com permissões e WinRM/DCOM acessíveis.
- A navegação do frontend é feita por vistas e abas, sem React Router.

---

## O que aprendi

- Desenhar e implementar uma **API REST** em camadas com FastAPI, SQLAlchemy e Pydantic.
- Implementar **autenticação por sessão** de forma segura (cookies HttpOnly, Argon2, revogação).
- Automatizar a **descoberta de rede** e a recolha de dados com PowerShell/CIM a partir de Python.
- Construir um **frontend React** com Material UI e testá-lo com Playwright.
- Usar **Docker Compose** com perfis e configurar um **reverse proxy Nginx**.
- Modelar o sistema com **UML** antes de escrever código.

---

> ⚠️ As funcionalidades de scan e de recolha remota destinam-se a redes onde o utilizador tem **autorização explícita** de administração.
