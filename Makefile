.PHONY: build run test release

build:
	npm ci
	npm run build
	go build -o bin/aster .

run: build
	./bin/aster -vault ./vault

test:
	go test ./...

release:
	npm ci
	npm run build
	go test ./...
	python3 scripts/package.py "$(VERSION)"
