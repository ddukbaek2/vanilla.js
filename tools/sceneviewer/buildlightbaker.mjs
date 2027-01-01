//==============================================================================
// 씬 에디터가 쓰는 라이트맵 굽기의 wasm 짓기. (굽는 셈은 러스트 저장소의 tools/lightbaker 하나다, 명령줄 도구와 같은 소스)
// - 실행: node tools/sceneviewer/buildlightbaker.mjs, 이어서 node tools/sceneviewer/build.mjs
//   러스트 저장소를 찾는 법은 tools/lightbaker.mjs 와 같다. (환경 변수 VANILLA_ENGINE_PATH, 기본은 이 저장소 옆의 vanilla-engine) rustup target add wasm32-unknown-unknown 이 되어 있어야 한다.
// - 나오는 파일: tools/sceneviewer/lightbaker.wasm. (저장소에 함께 둔다, 러스트의 굽는 셈을 고쳤으면 다시 짓는다)
// - 정적 라이브러리로 지은 뒤 내보낼 함수만 뿌리로 잇는다. 바로 cdylib 로 지으면 엔진이 쓰는 wasm-bindgen 의 설명 함수까지 모두 내보내져 두 배 반으로 커진다.
//==============================================================================
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as url from "node:url";

const System = globalThis;
const TARGET = "wasm32-unknown-unknown";
const STACK_BYTE_LENGTH = 1048576;
const scriptDirectory = path.dirname(url.fileURLToPath(import.meta.url));
const enginePath = path.resolve(process.env.VANILLA_ENGINE_PATH ?? path.join(scriptDirectory, "..", "..", "..", "vanilla-engine"));
const webSourcePath = path.join(enginePath, "tools", "lightbaker", "src", "web.rs");
const outputPath = path.join(scriptDirectory, "lightbaker.wasm");

//==============================================================================
// 이름이 붙은 덧칸(custom section) 지우기. (wasm-bindgen 의 설명과 이름표, 돌리는 데 쓰지 않는다)
//==============================================================================
function removeCustomSections(bytes) {
	const partList = [bytes.subarray(0, 8)];
	let position = 8;
	while (position < bytes.length) {
		const start = position;
		const kind = bytes[position++];
		let length = 0;
		for (let shift = 0, byte = 0x80; (byte & 0x80) !== 0; shift += 7) {
			byte = bytes[position++];
			length += (byte & 0x7F) * 2 ** shift;
		}
		position += length;
		if (kind !== 0) {
			partList.push(bytes.subarray(start, position));
		}
	}
	return System.Buffer.concat(partList);
}

if (!fs.existsSync(webSourcePath)) {
	console.error(`러스트 저장소를 찾지 못했다: ${enginePath} (환경 변수 VANILLA_ENGINE_PATH 로 가리킨다)`);
	process.exit(1);
}
// 막힌 자리를 알리는 글에 이 기계의 경로가 남지 않게 한다.
const environment = { ...process.env, RUSTFLAGS: `--remap-path-prefix=${enginePath}=vanilla-engine --remap-path-prefix=${os.homedir()}=~` };
execFileSync("cargo", ["rustc", "--release", "-p", "vanilla-engine-lightbaker", "--lib", "--crate-type", "staticlib", "--target", TARGET], { cwd: enginePath, stdio: "inherit", env: environment });
const readOutput = (command, argumentList) => execFileSync(command, argumentList, { cwd: enginePath, encoding: "utf8", maxBuffer: 1 << 28 });
const targetPath = JSON.parse(readOutput("cargo", ["metadata", "--no-deps", "--format-version", "1"])).target_directory;
const hostName = /^host: (.+)$/m.exec(readOutput("rustc", ["-vV"]))[1];
const linkerPath = path.join(readOutput("rustc", ["--print", "sysroot"]).trim(), "lib", "rustlib", hostName, "bin", process.platform === "win32" ? "rust-lld.exe" : "rust-lld");
const exportList = System.Array.from(fs.readFileSync(webSourcePath, "utf8").matchAll(/extern "C" fn (lightbaker_[a-z_]+)/g), ([, name]) => `--export=${name}`);
execFileSync(linkerPath, ["-flavor", "wasm", "--no-entry", "--gc-sections", "--strip-debug", "--stack-first", "-z", `stack-size=${STACK_BYTE_LENGTH}`, ...exportList, path.join(targetPath, TARGET, "release", "liblightbaker.a"), "-o", outputPath], { stdio: "inherit" });
const bytes = removeCustomSections(fs.readFileSync(outputPath));
const importList = System.WebAssembly.Module.imports(new System.WebAssembly.Module(bytes));
if (importList.length > 0) {
	console.error(`바깥 함수를 부르는 wasm 이 나왔다: ${importList.map(({ module, name }) => `${module}.${name}`).join(", ")}`);
	process.exit(1);
}
fs.writeFileSync(outputPath, bytes);
console.log("built:", outputPath, `(${(bytes.length / 1024 / 1024).toFixed(2)} MB)`);
