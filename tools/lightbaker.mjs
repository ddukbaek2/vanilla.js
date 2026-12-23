//==============================================================================
// 라이트맵과 라이트 프로브 굽기. (굽는 셈은 러스트 저장소의 명령줄 도구 vanilla-engine-lightbaker 가 하고, 이 파일은 그것을 찾아 부르는 겉이다)
// - 실행: node tools/lightbaker.mjs <장면.json> --out <낼 폴더> [--threads <수>] [--samples <수>] [--bounces <수>] [--points <자리.json>] [--quiet] [--baker <실행 파일>]
//   장면.json 은 LightBakeScene.toJsonText 가 쓴 자료이고, 낸 폴더는 LightmapBake.createFromFiles 가 읽는다. (두 엔진이 같은 파일을 쓴다)
// - 도구를 찾는 차례: --baker 나 환경 변수 VANILLA_LIGHTBAKER 의 실행 파일, 없으면 러스트 저장소(환경 변수 VANILLA_ENGINE_PATH, 기본은 이 저장소 옆의 vanilla-engine)에서 cargo 로 지어 부른다.
// - 코드에서는 runLightBaker(장면 파일, 낼 폴더, 꼴) 로 부른다.
//==============================================================================
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";

const System = globalThis;
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");

//==============================================================================
// 부를 명령 찾기.
//==============================================================================
/**
 * @param { string | null } bakerPath - 실행 파일. (없으면 null)
 * @returns { object } { command, argumentList, workingPath }. (찾지 못하면 까닭을 담아 던진다)
 */
function findBaker(bakerPath) {
	const executablePath = bakerPath !== null ? bakerPath : (process.env.VANILLA_LIGHTBAKER ?? null);
	if (executablePath !== null) {
		if (!fs.existsSync(executablePath)) {
			throw new System.Error(`굽는 도구의 실행 파일이 없다: ${executablePath}`);
		}
		return { command: executablePath, argumentList: [], workingPath: undefined };
	}
	const enginePath = path.resolve(process.env.VANILLA_ENGINE_PATH ?? path.join(repositoryPath, "..", "vanilla-engine"));
	const manifestPath = path.join(enginePath, "Cargo.toml");
	if (!fs.existsSync(manifestPath)) {
		throw new System.Error(`러스트 저장소를 찾지 못했다: ${enginePath} (환경 변수 VANILLA_ENGINE_PATH 로 저장소를, VANILLA_LIGHTBAKER 로 지어 둔 실행 파일을 가리킨다)`);
	}
	return { command: "cargo", argumentList: ["run", "--release", "--quiet", "--manifest-path", manifestPath, "-p", "vanilla-engine-lightbaker", "--"], workingPath: enginePath };
}

//==============================================================================
// 굽기.
//==============================================================================
/**
 * @param { string } scenePath - 장면 자료 파일.
 * @param { string } outputPath - 낼 폴더.
 * @param { object } [options] - { bakerPath 실행 파일, argumentList 도구에 더 줄 인자, isQuiet 진행을 찍지 않을지 }.
 */
export function runLightBaker(scenePath, outputPath, options = {}) {
	const { command, argumentList, workingPath } = findBaker(options.bakerPath ?? null);
	const bakeArguments = [...argumentList, path.resolve(scenePath), "--out", path.resolve(outputPath), ...(options.argumentList ?? []), ...(options.isQuiet === true ? ["--quiet"] : [])];
	const result = spawnSync(command, bakeArguments, { cwd: workingPath, stdio: ["ignore", "inherit", "inherit"] });
	if (result.error) {
		throw result.error;
	}
	if (result.status !== 0) {
		throw new System.Error(`굽는 도구가 끝 코드 ${result.status} 로 끝났다.`);
	}
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url)) {
	const restList = [];
	let scenePath = null;
	let outputPath = null;
	let bakerPath = null;
	for (let index = 2; index < process.argv.length; ++index) {
		const argument = process.argv[index];
		if (argument === "--out") {
			outputPath = process.argv[++index];
		}
		else if (argument === "--baker") {
			bakerPath = process.argv[++index];
		}
		else if (["--threads", "--samples", "--bounces", "--points"].includes(argument)) {
			restList.push(argument, process.argv[++index]);
		}
		else if (argument.startsWith("--") || scenePath !== null) {
			restList.push(argument);
		}
		else {
			scenePath = argument;
		}
	}
	if (scenePath === null || outputPath === null) {
		console.error("사용: node tools/lightbaker.mjs <장면.json> --out <낼 폴더> [--threads <수>] [--samples <수>] [--bounces <수>] [--points <자리.json>] [--quiet] [--baker <실행 파일>]");
		process.exit(1);
	}
	try {
		runLightBaker(scenePath, outputPath, { bakerPath: bakerPath, argumentList: restList });
	}
	catch (error) {
		console.error(error.message);
		process.exit(1);
	}
}
