import { VueQueryPlugin } from "@tanstack/vue-query";
import { createPinia } from "pinia";
import { createApp } from "vue";
import "./style.css";
import App from "./App.vue";
import { disableBrowserBehaviorInProduction } from "./lib/browser-behavior";
import { createQueryClient } from "./lib/queryClient";
import { startTrayIconRenderer } from "./lib/trayIcon";

disableBrowserBehaviorInProduction();
startTrayIconRenderer();
createApp(App)
  .use(createPinia())
  .use(VueQueryPlugin, { queryClient: createQueryClient() })
  .mount("#app");
