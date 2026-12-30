FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /app

COPY server.js index.html styles.css data.js app.js payment.html payment.js cabinet.html cabinet.js admin.html admin.js campaign.html campaign.js report.html report.js dogovor.html dogovor.js blagodar.html blagodar.js itogi.html itogi.js widget.html widget.js offer.html privacy.html legal.js unsubscribe.html unsubscribe.js api.js favicon.png apple-touch-icon.png ./
COPY assets ./assets

EXPOSE 8080

CMD ["node", "server.js"]
