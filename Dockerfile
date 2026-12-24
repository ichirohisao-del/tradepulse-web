FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY db ./db
COPY public ./public
COPY server.js ./
RUN mkdir -p /app/data
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
CMD ["node", "--no-warnings", "server.js"]
