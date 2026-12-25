//==============================================================================
// 묶음에서 등록 코드가 빠지지 않는지의 시험. (node tests/base/bundlesideeffects.test.mjs)
// - 이름을 받지 않고 부르는 모듈(import "./x.js")은 불러오는 것만으로 무언가를 등록한다. package.json 의 sideEffects 에 없으면 묶는 도구가 통째로 버린다.
//   그래서 src 안의 그런 모듈이 모두 sideEffects 에 적혔는지 본다. (묶음을 다시 짓지 않아도 잡힌다)
// - 소스에서 등록하는 엔진 셰이더가 build/vanilla.js 와 build/vanilla.min.js 에서도 찾아지는지 본다.
//   (LitMaterial 과 UnlitMaterial 의 메시 셰이더가 묶음에서 빠져, 소스로는 그려지는데 묶음으로는 못 그리던 일이 있었다)
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { check, finish } from "../testcheck.mjs";

const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const sideEffectList = JSON.parse(fs.readFileSync(path.join(repositoryPath, "package.json"), "utf8")).sideEffects.map((entry) => path.resolve(repositoryPath, entry));

const sourceFileList = fs.readdirSync(path.join(repositoryPath, "src"), { recursive: true }).map(String).filter((name) => name.endsWith(".js")).map((name) => path.join(repositoryPath, "src", name));
const shaderNameList = [];
let bareImportCount = 0;
for (const sourceFile of sourceFileList) {
	const text = fs.readFileSync(sourceFile, "utf8");
	for (const match of text.matchAll(/^import\s+["']([^"']+)["']/gm)) {
		const importedFile = path.resolve(path.dirname(sourceFile), match[1]);
		++bareImportCount;
		check(sideEffectList.includes(importedFile), "package.json 의 sideEffects 에 있다: " + path.relative(repositoryPath, importedFile));
	}
	if (/^ShaderLibrary\.register\(/m.test(text)) {
		for (const match of text.matchAll(/^\s*name: "(vanilla\/[^"]+)"/gm)) {
			shaderNameList.push(match[1]);
		}
	}
}
check(bareImportCount > 0, "이름 없이 부르는 모듈을 찾았다");
check(shaderNameList.includes("vanilla/litMesh") && shaderNameList.includes("vanilla/unlit"), "소스에서 셰이더 이름을 찾았다: " + shaderNameList.join(", "));

for (const bundleName of ["vanilla.js", "vanilla.min.js"]) {
	const bundle = await import(url.pathToFileURL(path.join(repositoryPath, "build", bundleName)).href);
	for (const shaderName of shaderNameList) {
		check(bundle.ShaderLibrary.find(shaderName) != null, bundleName + " 에서 찾아진다: " + shaderName);
	}
}
finish("bundlesideeffects");
