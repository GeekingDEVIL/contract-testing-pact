import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";

const require = createRequire(import.meta.url);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
    server.on("error", reject);
  });
}

export interface WireMockHandle {
  baseUrl: string;
  stop(): Promise<void>;
  resetScenarios(): Promise<void>;
}

/** Starts the WireMock standalone jar (from the `wiremock` npm package) on a free port with this repo's stubs. */
export async function startWireMock(
  rootDir = path.resolve(process.cwd(), "wiremock"),
): Promise<WireMockHandle> {
  const jar = path.join(
    path.dirname(require.resolve("wiremock/package.json")),
    "build",
    "wiremock-standalone-3.13.3.jar",
  );
  const port = await freePort();
  const child: ChildProcess = spawn(
    "java",
    ["-jar", jar, "--port", String(port), "--root-dir", rootDir, "--disable-banner", "--no-request-journal"],
    { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, JAVA_TOOL_OPTIONS: "" } },
  );
  const output: string[] = [];
  child.stdout?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/__admin/health`);
      if (res.ok) break;
    } catch {
      /* not up yet */
    }
    if (child.exitCode !== null) {
      throw new Error(`WireMock exited early with code ${child.exitCode}:\n${output.join("").slice(-2000)}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    baseUrl,
    async resetScenarios() {
      await fetch(`${baseUrl}/__admin/scenarios/reset`, { method: "POST" });
    },
    stop: () =>
      new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5000).unref();
      }),
  };
}
