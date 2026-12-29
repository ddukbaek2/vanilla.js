//==============================================================================
// 3D 씬의 오류. (node)
// - 코드와 이름과 자리, 안쪽의 까닭, 씬 에디터의 글이 엔진의 코드를 빠짐없이 옮기는지 본다. (던지는 자리마다의 코드는 러스트 저장소의 tests/assets/scene3d/reference.json 이 두 엔진을 견준다)
//==============================================================================
import fs from "node:fs";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { SceneError3D } from "../../src/graphics3d/sceneerror3d.js";
import { parseSceneText } from "../../src/graphics3d/scene3ddocument.js";
import { readErrorText, setViewerLanguage } from "../../tools/sceneviewer/viewertext.js";

const readSource = (name) => fs.readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");
const readError = (extra) => {
	try {
		parseSceneText(JSON.stringify({ kind: "scene3d", version: 1, ...extra }));
		return null;
	}
	catch (error) {
		return error;
	}
};

// 던진 오류의 칸.
const rangeError = readError({ objects: [{ name: "a" }, { name: "b", mesh: { type: "stairs", stepCount: 257 } }] });
check(rangeError instanceof SceneError3D && rangeError instanceof Error, "오류의 갈래");
checkEqual(JSON.stringify([rangeError.code, rangeError.nameList, rangeError.pathList]), JSON.stringify(["integerRangeExpected", ["1", "256"], ["objects[1].mesh.stepCount"]]), "틀린 칸");
checkEqual([rangeError.text, rangeError.message].join(), Array(2).fill("Scene3D: objects[1].mesh.stepCount 은(는) 1 ~ 256 의 정수 이어야 한다.").join(), "글은 그대로다");
checkEqual(rangeError.cause, undefined, "까닭이 없으면 비운다");
const wrapped = new SceneError3D("prefabUnreadable", "글", { pathList: ["house.scene3d.json"], cause: rangeError });
checkEqual(new SceneError3D("objectExpected", "글", { pathList: ["물체 \"나무\".mesh"] }).pathList[0], "objects \"나무\".mesh", "글의 자리를 칸의 자리로");

// 에디터의 글.
globalThis.document = { documentElement: {} };
setViewerLanguage("en");
checkEqual(readErrorText(wrapped), "Could not read the prefab house.scene3d.json. (objects[1].mesh.stepCount must be a whole number from 1 to 256)", "안쪽의 까닭까지");
checkEqual(readErrorText(new SceneError3D("textureUnreadable", "글", { pathList: ["a.png"], cause: new Error("한국어 까닭") })), "Could not read the texture a.png.", "옮기지 못하는 까닭은 뺀다");
checkEqual(readErrorText(new SceneError3D("textureUnreadable", "글", { pathList: ["a.png"], cause: new Error("InvalidStateError") })), "Could not read the texture a.png. (InvalidStateError)", "영어 까닭은 그대로");
checkEqual(readErrorText(new Error("Failed to fetch")), "Failed to fetch", "씬의 오류가 아니면 그대로");

// 엔진의 코드가 모두 에디터의 글에 있다.
const source = ["scene3ddocument", "scene3d", "scene3dfbx"].map((name) => readSource(`src/graphics3d/${name}.js`)).join("") + ["scenecolliderreader3d", "scenenavigation3d"].map((name) => readSource(`src/scenecollision3d/${name}.js`)).join("");
const codeSet = new Set(["terrainRotated", "terrainScaled", "foliageRotated", "foliageScaled", "asciiFbx", "unknownFormat"]);
for (const pattern of [/new SceneError3D\((?:isFoliage \? "(\w+)" : )?"(\w+)"/g, /createExpectation\("(\w+)"/g, /\bfail\("(\w+)"/g]) {
	for (const match of source.matchAll(pattern)) {
		match.slice(1).filter((code) => code !== undefined).forEach((code) => codeSet.add(code));
	}
}
check(codeSet.size > 60, "코드를 모았다: " + codeSet.size);
const guide = readSource("src/graphics3d/sceneerror3d.js");
for (const code of codeSet) {
	check(guide.includes(code), `${code} 이 문서에 있다`);
	for (const language of ["ko", "en"]) {
		setViewerLanguage(language);
		const text = readErrorText({ code: code, nameList: ["1", "2"], pathList: ["objects[0]"], message: "MISSING" });
		check(text !== "MISSING" && !text.includes("undefined") && !text.includes("{"), `${language} ${code}: ${text}`);
		checkEqual(/[\uac00-\ud7a3]/.test(text), language === "ko", `${language} ${code} 의 언어`);
	}
}
finish("sceneerror3d");
