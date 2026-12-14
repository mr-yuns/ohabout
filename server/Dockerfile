# 방 서버 컨테이너: 서버에서 docker/podman 으로 띄웁니다.
# 기반 이미지는 다이제스트로 고정합니다(같은 태그로 다른 이미지가 올라와도 그대로 쓰지 않게). 새 다이제스트는 Dependabot(docker)이 PR 로 올려요.
FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498
WORKDIR /app
# 잠금 파일(package-lock.json)에 적힌 판만 설치합니다(실패하면 잠금 파일을 무시하고 넘어가지 않고 멈춤).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
# /downloads 에는 팀원이 내려받을 앱 파일(ohabout-<버전>-arm64.zip, version.json)을 둡니다.
# DB(rooms.db)·첨부(files/)·매일 백업(backups/)은 /data 에만 씁니다. 그래서 컨테이너는 --read-only 로 띄울 수 있습니다.
ENV PORT=4610 HOST=0.0.0.0 ROOM_DB=/data/rooms.db ROOM_DOWNLOADS=/downloads
VOLUME ["/data", "/downloads"]
EXPOSE 4610
USER node
# 상태 확인: 30초마다 /api/health 의 healthy(DB 에 쓸 수 있는지)를 봅니다. docker ps 와 docker inspect 에 healthy/unhealthy 로 보입니다.
# Docker 는 unhealthy 만으로 다시 띄우지 않으므로, 고장이 이어지면 서버가 스스로 끝내고 재시작 정책(--restart unless-stopped)이 다시 띄웁니다.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD ["node", "--no-warnings", "src/healthcheck.js"]
CMD ["node", "--no-warnings", "src/server.js"]
