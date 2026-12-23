import { createRoot } from "react-dom/client";
import { Dashboard, useCI } from "@app-kit/ci";
function App() {
  return <Dashboard model={useCI()} />;
}
createRoot(document.getElementById("root")!).render(<App />);
