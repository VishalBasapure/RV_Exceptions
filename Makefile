.PHONY: up down logs migrate seed bake test acceptance

up:
	docker compose up --build

down:
	docker compose down

logs:
	docker compose logs -f

migrate:
	cd backend && alembic upgrade head

seed:
	cd backend && PYTHONPATH=. python -m app.seed

bake:
	python3 scripts/bake_routes.py

test:
	cd backend && pytest -v

acceptance:
	python3 scripts/acceptance.py
