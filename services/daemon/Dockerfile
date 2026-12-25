FROM golang:1.23-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY main.go ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/zy4-node-daemon .

FROM docker:27-cli
COPY --from=build /out/zy4-node-daemon /usr/local/bin/zy4-node-daemon
USER root
EXPOSE 4080
ENTRYPOINT ["/usr/local/bin/zy4-node-daemon"]
