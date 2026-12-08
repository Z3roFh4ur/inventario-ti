"""Engine SQLAlchemy, sessao e dependencia get_db para injecao nas rotas."""

# Configuracao da ligacao SQLAlchemy e sessoes da BD.
import os
from collections.abc import Generator
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker

# backend/.env (mesmo nivel que requirements.txt)
load_dotenv(Path(__file__).resolve().parents[2] / ".env")

DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip()
if not DATABASE_URL:
    raise RuntimeError(
        "DATABASE_URL nao definida. Cria o ficheiro backend/.env com DATABASE_URL=... "
        "(PostgreSQL local; ver README)."
    )

connect_args = {}
if DATABASE_URL.startswith("sqlite"):
    connect_args["check_same_thread"] = False
else:
    # Argumentos passados diretamente ao psycopg2 (driver PostgreSQL) por baixo do SQLAlchemy.
    # connect_timeout: quanto tempo esperar para ABRIR uma ligacao nova antes de desistir.
    # options=statement_timeout: quanto tempo o Postgres deixa UMA query correr antes de a matar.
    # Sem estes dois limites, uma ligacao presa (ex.: falha de rede local momentanea) podia
    # bloquear um pedido para sempre; com eles, falha em segundos e a app recupera sozinha.
    connect_args["connect_timeout"] = 5
    connect_args["options"] = "-c statement_timeout=15000"

# Configuracao do pool de ligacoes (o SQLAlchemy mantem um conjunto de ligacoes TCP
# abertas e reutiliza-as entre pedidos, em vez de abrir uma nova ligacao a cada pedido).
# pool_size: ligacoes mantidas sempre abertas. max_overflow: extra permitidas em picos.
# pool_timeout: quanto tempo um pedido espera por uma ligacao livre antes de desistir
# (por defeito ficaria a espera para sempre se o pool esgotasse). pool_pre_ping: testa
# cada ligacao antes de a entregar, descartando-a silenciosamente se estiver morta.
# pool_recycle: fecha e renova ligacoes com mais de 30 min (evita ligacoes "podres").
_pool_kwargs = (
    {}
    if DATABASE_URL.startswith("sqlite")
    else {
        "pool_size": 10,
        "max_overflow": 20,
        "pool_timeout": 10,
        "pool_pre_ping": True,
        "pool_recycle": 1800,
    }
)

# Motor SQLAlchemy: representa a ligacao a base de dados (URL + driver) e gere o pool acima.
engine = create_engine(DATABASE_URL, connect_args=connect_args, **_pool_kwargs)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db() -> Generator[Session, None, None]:
    """Abre sessao por pedido HTTP e fecha ao terminar (padrao FastAPI)."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
