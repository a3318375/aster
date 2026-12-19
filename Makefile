.PHONY: build run test release

build:
	npm ci
	npm run build
	go build -o bin/yoyowiki .

run: build
	./bin/yoyowiki -vault ./vault -archive-db ./bin/dev-projects.sqlite3

test:
	go test ./...

release:
	npm ci
	npm run build
	go test ./...
	python3 scripts/package.py "$(VERSION)"
