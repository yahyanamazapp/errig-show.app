FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /app

COPY server.js index.html styles.css data.js app.js payment.html payment.js ./

EXPOSE 8080

CMD ["node", "server.js"]
