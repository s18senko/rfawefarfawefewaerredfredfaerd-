// vite.config.js
import { defineConfig } from 'vite'
import { resolve } from 'path'

export default defineConfig({
  // Корневая папка проекта (где лежит index.html)
  root: 'src/',

  // Настройки сервера разработки
  server: {
    port: 5173,           // порт, на котором запускается (можно изменить)
    open: true,           // автоматически открывать браузер при запуске
    strictPort: false,    // если порт занят — предложит другой
  },

  // Настройки сборки (build)
  build: {
    outDir: 'dist',       // папка, куда собирается финальный проект
    emptyOutDir: true,    // очищать dist перед каждой сборкой

    rollupOptions: {
      // Указываем все входные HTML-файлы (многостраничное приложение)
      input: {
        main: resolve(__dirname, 'src/index.html'),
        check: resolve(__dirname, 'src/check.html')
      }
    },

    // Целевой браузер (современный)
    target: 'es2020',

    // Уменьшаем предупреждения о размере чанков (если много JS)
    chunkSizeWarningLimit: 1500
  },

  // Оптимизация зависимостей (чтобы vite быстрее стартовал)
  optimizeDeps: {
    include: [
      'ethers'  // если используешь ethers через esm.sh или npm
    ]
  },

  // Плагины (если нужно добавить что-то позже)
  plugins: []
})