import { createRoot } from "react-dom/client";
import { Releases, useReleases } from "./releases.tsx";
function App() {
  return <Releases model={useReleases()} standalone />;
}
createRoot(document.getElementById("root")!).render(<App />);
