//==============================================================================
// 3D 씬 파일 꼴의 시험. (node tests/graphics3d/scene3ddocument.test.mjs, 헤드리스 크롬이 없어도 된다)
// - 1. 왕복: 읽고 쓰면 칸의 차례와 모르는 칸이 그대로고, 두 번 쓰면 바이트까지 같다. 손으로 쓴 꼴(한 줄 배열, 탭)이면 원래 글과 바이트까지 같다.
// - 2. 고치기: 준 칸만 바뀌고 null 은 지우며 목록은 통째로 바뀐다. 모르는 칸은 남는다.
// - 3. 상대 경로: ".", "..", 역슬래시, 폴더 잇기, 주소로 바꾸기(공백, 한글, #).
// - 4. 잘못된 글: 틀린 칸의 자리를 적은 오류.
// - 5. 엔진과의 짝: 고르는 글이 엔진의 열거와 같고, 후처리와 바깥선과 툰 빛 반응과 장면 빛과 재질의 세터가 모두 씬 파일의 칸을 가진다. (세터를 더하면 이 표에도 더해야 통과한다)
// - 6. 기본 씬 파일(tools/sceneviewer/scenes)이 읽히고 저장한 꼴 그대로다. 모델을 끼워 보는 셋(studio, toon, realistic)은 빈 자리가 하나씩이고, 편집의 시작 틀(empty, outdoor, example)은 없다.
// - 7. 맞추기 셈: 물체의 fit, 카메라의 fit, 그림자의 덮는 자리.
// - 러스트 판(vanilla-engine) src/graphics3d/scene3ddocumenttests.rs 가 같은 자료와 같은 기준이다.
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import * as vanilla from "../../import.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { readFitShadow, readFitTransform, readFitView } from "../../src/graphics3d/scene3dbounds.js";
import { cloneSceneValue, isSameSceneValue, joinScenePath, MATERIAL_STATE_TABLE, MATERIAL_TABLE_BY_TYPE, mergeSceneRecord, parseSceneText, readSceneDirectory, readSceneFileUrl, SCENE_TABLE, writeSceneText } from "../../src/graphics3d/scene3ddocument.js";

const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");

//==============================================================================
// 던진 오류의 글 읽기. (던지지 않으면 실패)
//==============================================================================
function readErrorText(callback, message) {
	try {
		callback();
	}
	catch (error) {
		return error.message;
	}
	check(false, message + ": 던져야 한다");
	return "";
}

//==============================================================================
// 1. 왕복.
//==============================================================================
const SOURCE_TEXT = `{
	"kind": "scene3d",
	"version": 1,
	"futureHeader": { "a": [1, 2, 3] },
	"name": "왕복",
	"light": {
		"sunColor": [1, 0.5, 0.25],
		"futureLight": "kept",
		"sunDirection": [0, -1, 0]
	},
	"objects": [
		{
			"name": "ball",
			"futureTag": null,
			"mesh": {
				"type": "sphere",
				"futureSmoothness": 0.1
			}
		}
	],
	"futureList": [
		{
			"b": true
		}
	],
	"empty": {},
	"none": []
}
`;
const NORMAL_TEXT = SOURCE_TEXT.replace(`{ "a": [1, 2, 3] }`, `{\n\t\t"a": [1, 2, 3]\n\t}`);
const parsedData = parseSceneText(SOURCE_TEXT);
const writtenText = writeSceneText(parsedData);
checkEqual(writtenText, NORMAL_TEXT, "칸의 차례와 모르는 칸");
checkEqual(writeSceneText(parsedData), writtenText, "두 번 쓰기");
checkEqual(writeSceneText(parseSceneText(writtenText)), writtenText, "다시 읽고 쓰기");
checkEqual(writeSceneText(parseSceneText("\ufeff" + SOURCE_TEXT)), NORMAL_TEXT, "앞의 BOM");
checkEqual(writeSceneText({ value: 0.1 + 0.2, small: 1e-7, big: 123456789012 }), `{\n\t"value": 0.30000000000000004,\n\t"small": 1e-7,\n\t"big": 123456789012\n}\n`, "수의 글");

//==============================================================================
// 2. 고치기.
//==============================================================================
const mergedLight = mergeSceneRecord(parsedData.light, { sunColor: [2, 2, 2], skyColor: [0, 0, 1], sunDirection: null });
checkEqual(JSON.stringify(mergedLight), `{"sunColor":[2,2,2],"futureLight":"kept","skyColor":[0,0,1]}`, "준 칸만 고침");
checkEqual(JSON.stringify(parsedData.light.sunColor), "[1,0.5,0.25]", "원래 값은 그대로");
checkEqual(JSON.stringify(mergeSceneRecord({ bloom: { strength: 1, knee: 2 } }, { bloom: { strength: 3 } })), `{"bloom":{"strength":3,"knee":2}}`, "안쪽 객체도 준 칸만");
check(isSameSceneValue({ a: 1, b: [1, { c: null }] }, { b: [1, {}], a: 1 }), "차례와 null 은 보지 않는다");
check(!isSameSceneValue({ a: [1, 2] }, { a: [2, 1] }), "배열의 차례는 본다");
const clonedData = cloneSceneValue(parsedData);
clonedData.objects[0].mesh.type = "box";
checkEqual(parsedData.objects[0].mesh.type, "sphere", "깊은 사본");

//==============================================================================
// 3. 상대 경로.
//==============================================================================
checkEqual(joinScenePath("", "textures/./a.png"), "textures/a.png", "점 마디");
checkEqual(joinScenePath("", "textures/../models/fox.glb"), "models/fox.glb", "위 마디");
checkEqual(joinScenePath("", "../shared/fox.glb"), "../shared/fox.glb", "씬 폴더의 위");
checkEqual(joinScenePath("room/baked", "../lightmap0.ktx2"), "room/lightmap0.ktx2", "폴더에 잇기");
checkEqual(joinScenePath("", "textures\\skin.png"), "textures/skin.png", "역슬래시");
checkEqual(joinScenePath("room", "https://example.com/a.png"), "https://example.com/a.png", "주소는 그대로");
checkEqual(joinScenePath("room", "/assets/a.png"), "/assets/a.png", "뿌리에서 본 경로");
checkEqual(readSceneDirectory("room/baked/lightmap.json"), "room/baked", "파일의 폴더");
checkEqual(readSceneDirectory("lightmap.json"), "", "씬 폴더의 파일");
checkEqual(readSceneFileUrl("https://example.com/scenes/room.scene3d.json?version=3", "../models/fox.glb"), "https://example.com/models/fox.glb", "씬 주소에서 본 주소");
checkEqual(readSceneFileUrl("https://example.com/scenes/room.scene3d.json", "무늬 #1.png"), "https://example.com/scenes/" + encodeURIComponent("무늬 #1.png"), "공백과 한글과 #");
checkEqual(readSceneFileUrl("https://example.com/scenes/room.scene3d.json", "https://other.com/a.glb?key=1"), "https://other.com/a.glb?key=1", "바깥 주소");

// 점광이 물체마다의 한도보다 많은 씬도 읽고 모두 지킨다.
const manyLightData = parseSceneText(JSON.stringify({ kind: "scene3d", version: 1, light: { pointLights: Array.from({ length: 300 }, (unused, index) => ({ position: [index, 2, 0], range: 4 })) } }));
checkEqual(manyLightData.light.pointLights.length, 300, "점광 300 개의 씬");

//==============================================================================
// 4. 잘못된 글.
//==============================================================================
const readSceneError = (extra) => readErrorText(() => parseSceneText(JSON.stringify({ kind: "scene3d", version: 1, ...extra })), JSON.stringify(extra));
for (const [text, word] of [
	["{ kind: 1 }", "JSON 이 아니다"],
	["[]", "3D 씬 파일이 아니다"],
	[`{ "kind": "lightmapBake", "version": 1 }`, "3D 씬 파일이 아니다"],
	[`{ "kind": "scene3d" }`, "version"],
	[`{ "kind": "scene3d", "version": 1.5 }`, "version"],
	[`{ "kind": "scene3d", "version": 2 }`, "2 판"],
]) {
	const errorText = readErrorText(() => parseSceneText(text), text);
	check(errorText.includes(word), `${text} 의 오류: ${errorText}`);
}
for (const [extra, word] of [
	[{ colorSpace: "srgb" }, "colorSpace"],
	[{ light: { sunDirection: [0, 1] } }, "light.sunDirection"],
	[{ light: { sunColor: ["1", 0, 0] } }, "light.sunColor"],
	[{ light: { pointLights: [{ position: [0, 0, 0] }, { intensity: "strong" }] } }, "light.pointLights[1].intensity"],
	[{ postProcess: { bloom: 1 } }, "postProcess.bloom"],
	[{ postProcess: { toneMapping: "filmic" } }, "postProcess.toneMapping"],
	[{ fog: { color: [1, 1, 1] } }, "fog.startDistance"],
	[{ cameras: [{ name: "a" }, { name: "a" }] }, "겹친다"],
	[{ cameras: [{ fieldOfView: 1 }] }, "cameras[0].name"],
	[{ activeCamera: "side", cameras: [{ name: "main" }] }, "side"],
	[{ materials: [{ name: "a", type: "metal" }] }, "materials[0].type"],
	[{ materials: [{ name: "a", baseColorTexture: { isRepeated: false } }] }, "materials[0].baseColorTexture"],
	[{ materials: [{ name: "a", type: "toon", shadeColorBlend: "screen" }] }, "materials[0].shadeColorBlend"],
	[{ objects: {} }, "objects"],
	[{ objects: [{ name: "a", position: [0, 0, null] }] }, "objects[0].position"],
	[{ objects: [{ name: "a", mesh: { type: "teapot" } }] }, "objects[0].mesh.type"],
	[{ objects: [{ name: "a", mesh: {}, model: "a.glb" }] }, "하나만"],
	[{ objects: [{ name: "a", material: "steel" }] }, "steel"],
	[{ objects: [{ name: "a", drawableMaterials: [{ drawable: 0, material: "steel" }] }] }, "steel"],
	[{ objects: [{ name: "a", drawableMaterials: [{ drawable: -1 }] }] }, "objects[0].drawableMaterials[0].drawable"],
	[{ objects: [{ name: "a", parent: "b" }] }, "부모"],
	[{ objects: [{ name: "a", light: { type: "area" } }] }, "objects[0].light.type"],
	[{ objects: [{ name: "a", light: { range: "far" } }] }, "objects[0].light.range"],
	[{ objects: [{ name: "a", prefab: "a.scene3d.json", light: {} }] }, "prefab 과 light"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain" }, light: {} }] }, "terrain 과 light"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage" }, light: {} }] }, "foliage 와 light"],
	[{ cameras: [{ name: "a", parent: "car" }] }, "cameras[0] 의 부모 \"car\""],
	[{ reflectionProbes: [{}, { parent: "car" }], objects: [{ name: "a" }] }, "reflectionProbes[1] 의 부모 \"car\""],
	[{ objects: [{ name: "a", parent: "b" }, { name: "b", parent: "a" }] }, "돌고 돈다"],
	[{ objects: [{ name: "a", drawOptions: { castsShadow: "no" } }] }, "objects[0].drawOptions.castsShadow"],
	[{ reflectionProbes: [{ refresh: "always" }] }, "reflectionProbes[0].refresh"],
	[{ objects: [{ name: "a", terrain: {} }] }, "objects[0].terrain.file"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain", materialType: "unlit" } }] }, "objects[0].terrain.materialType"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain", layers: Array.from({ length: 17 }, () => ({})) } }] }, "objects[0].terrain.layers"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain", layers: [{}, { tileSize: 0 }] } }] }, "objects[0].terrain.layers[1].tileSize"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain", layers: [{ baseColorTexture: 1 }] } }] }, "objects[0].terrain.layers[0].baseColorTexture"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain", textureSize: 4097 } }] }, "objects[0].terrain.textureSize"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain", heightTransition: 1.5 } }] }, "objects[0].terrain.heightTransition"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain" }, rotation: [0, 1, 0, 0] }] }, "objects[0].rotation"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain" }, scale: [1, 2, 1] }] }, "objects[0].scale"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain" }, model: "a.glb" }] }, "terrain 과 model"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain" }, prefab: "a.scene3d.json" }] }, "prefab"],
	[{ objects: [{ name: "a", foliage: {} }] }, "objects[0].foliage.file"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage" }, terrain: { file: "a.terrain" } }] }, "terrain 과 foliage"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage" }, mesh: { type: "box" } }] }, "foliage 와 mesh"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage" }, prefab: "a.scene3d.json" }] }, "prefab"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage" }, rotation: [0, 1, 0, 0] }] }, "objects[0].rotation"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage" }, scale: [1, 2, 1] }] }, "objects[0].scale"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", surface: 3 } }] }, "objects[0].foliage.surface"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", wind: { strength: 2 } } }] }, "objects[0].foliage.wind.strength"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: Array.from({ length: 257 }, () => ({})) } }] }, "objects[0].foliage.types"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: Array.from({ length: 9 }, () => ({ model: "a.glb" })) }] } }] }, "objects[0].foliage.types[0].levels"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: [{}] }] } }] }, "objects[0].foliage.types[0].levels[0]"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: [{ model: "a.glb", mesh: { type: "grassTuft" } }] }] } }] }, "objects[0].foliage.types[0].levels[0]"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: [{ mesh: { type: "box" } }] }] } }] }, "levels[0].mesh.type"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: [{ mesh: {} }] }] } }] }, "levels[0].mesh.type"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: [{ mesh: { type: "grassTuft", bladeCount: 300 } }] }] } }] }, "levels[0].mesh.bladeCount"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: [{ mesh: { type: "grassTuft", tipColor: "green" } }] }] } }] }, "levels[0].mesh.tipColor"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ levels: [{ mesh: { type: "crossPlane" }, material: "leaf" }] }] } }] }, "leaf"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { type: "mesh" } }] }, "objects[0].collider.type"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { size: [1, 0, 1] } }] }, "objects[0].collider.size"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { radius: 0 } }] }, "objects[0].collider.radius"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { friction: -1 } }] }, "objects[0].collider.friction"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { categoryBits: 4294967296 } }] }, "objects[0].collider.categoryBits"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { groupIndex: 0.5 } }] }, "objects[0].collider.groupIndex"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { type: "convexHull", maximumVertices: 65 } }] }, "objects[0].collider.maximumVertices"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, collider: { type: "heightField" } }] }, "heightField 는 terrain"],
	[{ objects: [{ name: "a", terrain: { file: "a.terrain" }, collider: { type: "box" } }] }, "지형의 충돌은 heightField"],
	[{ objects: [{ name: "a", prefab: "a.scene3d.json", collider: {} }] }, "프리팹을 놓은 물체"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage" }, collider: {} }] }, "foliage.types"],
	[{ objects: [{ name: "a", collider: {} }] }, "모형도 도형도 없는"],
	[{ objects: [{ name: "a", collider: { type: "capsule", radius: 1 } }] }, "모형도 도형도 없는"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ collider: { type: "capsule", radius: 1 } }] } }] }, "objects[0].foliage.types[0].collider"],
	[{ objects: [{ name: "a", foliage: { file: "a.foliage", types: [{ collider: { type: "convexHull" } }] } }] }, "objects[0].foliage.types[0].collider.type"],
	[{ objects: [{ name: "a", navigation: { area: 64 } }] }, "objects[0].navigation.area"],
	[{ objects: [{ name: "a", navigationVolume: {} }] }, "objects[0].navigationVolume.size"],
	[{ objects: [{ name: "a", mesh: { type: "box" }, streaming: { loadDistance: 1 } }] }, "objects[0].streaming 은(는) prefab 이 있는"],
	[{ objects: [{ name: "a", prefab: "a.scene3d.json", streaming: {} }] }, "objects[0].streaming.loadDistance"],
	[{ objects: [{ name: "a", prefab: "a.scene3d.json", lightmapNames: { b: 1 } }] }, "objects[0].lightmapNames"],
	[{ objects: [{ name: "a", prefab: "a.scene3d.json", streaming: { loadDistance: -1 } }] }, "objects[0].streaming.loadDistance"],
	[{ objects: [{ name: "a", prefab: "a.scene3d.json", streaming: { loadDistance: 10, unloadDistance: 9.5 } }] }, "objects[0].streaming.unloadDistance"],
	[{ objects: [{ name: "a", prefab: "a.scene3d.json", streaming: { loadDistance: 10, size: [1, 0, 1] } }] }, "objects[0].streaming.size"],
	[{ navigation: { cellSize: 0 } }, "navigation.cellSize"],
	[{ navigation: { slopeLimit: 2 } }, "navigation.slopeLimit"],
	[{ navigation: { tileSize: 12 } }, "navigation.tileSize"],
	[{ navigation: { areas: [{ name: "water" }] } }, "navigation.areas[0].index"],
	[{ navigation: { areas: [{ index: 2 }, { index: 2 }] } }, "구역 2"],
	[{ navigation: { areas: [{ index: 2, cost: 0 }] } }, "navigation.areas[0].cost"],
]) {
	const errorText = readSceneError(extra);
	check(errorText.startsWith("Scene3D: ") && errorText.includes(word), `${JSON.stringify(extra)} 의 오류: ${errorText}`);
}
parseSceneText(JSON.stringify({ kind: "scene3d", version: 1, light: { sunDirection: null }, objects: [{ name: "a", mesh: null, model: null }] }));
parseSceneText(JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "a", isMtoonFollowed: true, model: "a.vrm" }, { name: "b", rotation: [0, 0, 0, 1], scale: [1, 1, 1], terrain: { file: "a.terrain", layers: [{ name: "grass", tileSize: null }] }, drawOptions: { castsShadow: false } }] }));

//==============================================================================
// 5. 엔진과의 짝.
//==============================================================================
//==============================================================================
// 표의 칸 찾기. ("postProcess.bloom.strength" 처럼 이은 이름)
//==============================================================================
function findType(table, pathText) {
	let type = { table: table };
	for (const name of pathText.split(".")) {
		const currentTable = type.table !== undefined ? type.table : (type.list !== undefined ? type.list.table : undefined);
		type = currentTable !== undefined ? currentTable[name] : undefined;
		if (type === undefined) {
			return undefined;
		}
	}
	return type;
}
const checkChoice = (pathText, enumeration, table = SCENE_TABLE) => {
	const type = findType(table, pathText);
	check(type !== undefined && type.choice !== undefined, `${pathText} 은 고르는 칸`);
	checkEqual(type.choice.slice().sort().join(","), Object.values(enumeration).sort().join(","), `${pathText} 와 엔진의 열거`);
};
checkChoice("colorSpace", vanilla.ColorSpace);
checkChoice("light.sunBakeMode", vanilla.LightBakeMode);
checkChoice("objects.light.bakeMode", vanilla.LightBakeMode);
checkChoice("shadow.filter", vanilla.ShadowFilter);
checkChoice("shadow.updateMode", vanilla.ShadowUpdateMode);
checkChoice("postProcess.toneMapping", vanilla.ToneMapping);
checkChoice("postProcess.ambientOcclusion.method", vanilla.AmbientOcclusionMethod);
checkChoice("screenOutline.unit", vanilla.OutlineWidthUnit);
checkChoice("hairShadow.path", vanilla.FrontHairShadowPath);
checkChoice("reflectionProbes.refresh", vanilla.ReflectionProbeRefresh);
checkChoice("cullMode", vanilla.CullMode, MATERIAL_STATE_TABLE);
checkChoice("depthCompare", vanilla.CompareFunction, MATERIAL_STATE_TABLE);
checkChoice("receivesIndirect", vanilla.IndirectSource, MATERIAL_STATE_TABLE);
checkChoice("stencilState.passOperation", vanilla.StencilOperation, MATERIAL_STATE_TABLE);
checkChoice("blendMode", vanilla.ToonBlendMode, MATERIAL_TABLE_BY_TYPE.toon);
checkChoice("dissolveMode", vanilla.ToonDissolveMode, MATERIAL_TABLE_BY_TYPE.toon);
checkChoice("matcapBlend", vanilla.ToonMatcapBlend, MATERIAL_TABLE_BY_TYPE.toon);
checkChoice("shadeColorBlend", vanilla.ToonShadeColorBlend, MATERIAL_TABLE_BY_TYPE.toon);
checkChoice("outlineBaseColorMode", vanilla.ToonOutlineBaseColorMode, MATERIAL_TABLE_BY_TYPE.toon);
checkChoice("sunDirectionSpace", vanilla.ToonSunDirectionSpace, MATERIAL_TABLE_BY_TYPE.toon);
checkChoice("sunDirectionBlend", vanilla.ToonSunDirectionBlend, MATERIAL_TABLE_BY_TYPE.toon);
checkChoice("vertexDiffuseChannel", vanilla.ToonVertexDetailChannel, MATERIAL_TABLE_BY_TYPE.toon);

// 세터마다의 칸. (null 은 씬 파일에 담을 값이 아닌 것: 품질 따름, 그리기 줄이 프레임마다 부르는 것, 객체를 받아 쥐는 것)
const SETTER_TABLE_LIST = [
	[vanilla.PostProcessStack, SCENE_TABLE, {
		setAlphaOutput: "environment.backgroundAlpha", setAmbientOcclusion: "postProcess.ambientOcclusion.isEnabled", setAmbientOcclusionColor: "postProcess.ambientOcclusion.color", setAmbientOcclusionMethod: "postProcess.ambientOcclusion.method",
		setAmbientOcclusionMultiBounce: "postProcess.ambientOcclusion.isMultiBounce", setAmbientOcclusionParameters: "postProcess.ambientOcclusion.intensity", setBloom: "postProcess.bloom.strength", setBloomFloatColor: "postProcess.bloom.isFloatColor",
		setBloomLevels: "postProcess.bloom.levelCount", setBloomMaximumIterationCount: "postProcess.bloom.maximumIterationCount", setBloomResolutionScale: "postProcess.bloom.resolutionScale", setBrightness: "postProcess.brightness",
		setCapsuleOcclusion: "postProcess.capsuleOcclusion.capsules", setColorGrade: "postProcess.colorGrade.saturation", setColorLookup: "postProcess.colorLookup.file", setDepthRim: "postProcess.depthRim.width", setDepthRimLineStrength: null,
		setExposure: "postProcess.exposure", setFxaa: "postProcess.fxaa.sharpenStrength", setGlare: "postProcess.glare.streakCount", setLitArea: "postProcess.litArea.center", setMultisampleDiscardedAfterResolve: "postProcess.isMultisampleDiscardedAfterResolve",
		setQualityFollowing: null, setResolutionScale: "postProcess.resolutionScale", setSampleCount: "postProcess.sampleCount", setScreenReflection: "postProcess.screenReflection.maximumSteps", setScreenReflectionLineStrength: null,
		setSubsurfaceScattering: "postProcess.subsurfaceScattering.scatterWidth", setToneMapping: "postProcess.toneMapping", setVignette: "postProcess.vignetteStrength",
	}],
	[vanilla.ScreenOutline, SCENE_TABLE, {
		setColor: "screenOutline.color", setCrease: "screenOutline.crease.angle", setDepthMargin: "screenOutline.depthMargin", setDepthThreshold: "screenOutline.depthThreshold", setFocusDistance: "screenOutline.focusDistance", setFullResolutionRequired: null,
		setHdrOutput: null, setJointBlockRenderer: null, setLineColor: "screenOutline.lineColors.color", setQualityFollowing: null, setResolutionScale: "screenOutline.resolutionScale", setTextureStreaming: null, setWidth: "screenOutline.width",
	}],
	[vanilla.LightEnvironment, SCENE_TABLE, {
		setEnvironmentExposure: "environment.exposure", setEnvironmentMap: "environment.file", setEnvironmentRotation: "environment.rotation", setFillBakeMode: "light.fillBakeMode", setFillLight: "light.fillColor", setFog: "fog.color", setIndirectMode: "environment.indirectMode",
		setLight: "light.skyColor", setLightProbes: "lightProbes", setLightmapBicubic: "light.isLightmapBicubic", setLightmapDirectional: "light.isLightmapDirectional", setLightmaps: "lightmap", setPointLightLimit: "light.pointLightLimit", setPointLights: "light.pointLights",
		setQualityFollowing: null, setReflectionEnabled: "environment.isReflectionEnabled", setReflectionIntensity: "environment.reflectionIntensity", setReflectionProbeBlending: "environment.isReflectionProbeBlending",
		setReflectionProbeBoxProjection: "environment.isReflectionProbeBoxProjection", setReflectionProbes: "reflectionProbes", setShadowAtlas: "shadow.atlas", setShadowMap: "shadow.strength", setSkyBlur: "environment.skyBlur", setSkyVisible: "environment.isSkyVisible",
		setSunBakeMode: "light.sunBakeMode", setSunDirection: "light.sunDirection",
	}],
	[vanilla.ShadowMap, SCENE_TABLE, {
		setBias: "shadow.normalBias", setCharacterResolution: "shadow.characterResolution", setCharacterShadowEnabled: "shadow.characterResolution", setFocusStep: "shadow.focusStep", setLightAngularRadius: "shadow.lightAngularRadius", setQualityFollowing: null,
		setResolution: "shadow.resolution", setUpdateMode: "shadow.updateMode",
	}],
	[vanilla.ProceduralSky, SCENE_TABLE, {
		setGroundColor: "environment.sky.groundColor", setHorizonColor: "environment.sky.horizonColor", setSun: "environment.sky.sun", setSunDirection: "environment.sky.sunDirection", setSunFollowing: "environment.sky.sunDirection", setSunsetColor: "environment.sky.sunsetColor",
		setZenithColor: "environment.sky.zenithColor",
	}],
	[vanilla.ToonLightResponse, SCENE_TABLE, {
		setBacklight: "toon.backlight", setBandCount: "toon.bandCount", setBandRamp: "toon.bandRamp", setEnvironmentDiffuse: "toon.isEnvironmentDiffuse", setLightColorUsage: "toon.lightColorUsage", setLightColorUsageAmount: "toon.lightColorUsage",
		setLightIntensityLimited: "toon.isLightIntensityLimited", setLightModel: "light.isEnergyNormalized", setLightProbeDiffuse: "toon.isLightProbeDiffuse", setLightmapDiffuse: "toon.isLightmapDiffuse", setRampTexture: "toon.rampTexture", setRimLift: "toon.rimLight.lift", setRimLight: "toon.rimLight",
		setRimShade: "toon.rimShade", setShade: "toon.shade", setShadeRamp: "toon.shadeRamp", setShadeRimLight: "toon.shadeRimLight", setSpecular: "toon.specular", setSpecularRamp: "toon.specularRamp",
	}],
	[vanilla.MaterialBase, MATERIAL_STATE_TABLE, {
		setAlphaCutoff: "alphaCutoff", setBlendMode: "blendMode", setCastsShadow: "castsShadow", setCullMode: "cullMode", setDepthCompare: "depthCompare", setDepthTest: "depthTest", setDepthWrite: "depthWrite", setReceivesFog: "receivesFog",
		setReceivesIndirect: "receivesIndirect", setReceivesShadow: "receivesShadow", setRenderQueue: "renderQueue", setStencilState: "stencilState",
	}],
	[vanilla.LitMaterial, MATERIAL_TABLE_BY_TYPE.lit, {
		setBaseColorFactor: "baseColorFactor", setBaseColorTexture: "baseColorTexture", setEmissiveFactor: "emissiveFactor", setEmissiveTexture: "emissiveTexture", setMetallicFactor: "metallicFactor", setMetallicRoughnessTexture: "metallicRoughnessTexture",
		setNormalScale: "normalScale", setNormalTexture: "normalTexture", setOcclusionTexture: "occlusionTexture", setOpacity: "opacity", setOpacityTexture: "opacityTexture", setRoughnessFactor: "roughnessFactor", setShadowExtinction: "shadowExtinction",
		setSpecularTexture: "specularTexture", setSubsurfaceFactor: "subsurfaceFactor", setTexture: null, setUseAlphaCutout: null,
	}],
	[vanilla.UnlitMaterial, MATERIAL_TABLE_BY_TYPE.unlit, { setBaseColorFactor: "baseColorFactor", setBaseColorTexture: "baseColorTexture", setEmissiveFactor: "emissiveFactor", setOpacity: "opacity" }],
	[vanilla.SkinMaterial, MATERIAL_TABLE_BY_TYPE.skin, {
		setDetail: "detailStrength", setDetailTexture: "detailTexture", setEyeClosure: "eyeClosure", setEyeParameters: "eyeParameters", setHairFringe: "isHairFringeUsed", setHairParameters: "hairParameters", setHairSway: "hairSwayAmplitude", setHairTangentTexture: "hairTangentTexture",
		setIrisTextures: "irisColorTexture", setMicroDetail: "microTiling", setMicroTexture: "microTexture", setRoughnessRange: "roughnessRange", setShading: "shading", setSheenStrength: "sheenStrength", setSkinTexture: null, setSpecularStrength: "specularStrength",
		setSubsurfaceAmount: "subsurfaceAmount", setTexture: null, setWrinkleChannelWeight: null, setWrinkleMaps: null, setWrinkleTextures: null,
	}],
];
for (const [engineClass, table, setterTable] of SETTER_TABLE_LIST) {
	const setterNameList = Object.getOwnPropertyNames(engineClass.prototype).filter((name) => /^set[A-Z]/.test(name)).sort();
	checkEqual(setterNameList.join(","), Object.keys(setterTable).sort().join(","), `${engineClass.name} 의 세터마다 씬 파일의 칸`);
	for (const setterName of setterNameList) {
		if (setterTable[setterName] !== null) {
			check(findType(table, setterTable[setterName]) !== undefined, `${engineClass.name}.${setterName} 의 칸 ${setterTable[setterName]} 이 표에 없다`);
		}
	}
}

//==============================================================================
// 6. 기본 씬 파일.
//==============================================================================
const scenesPath = path.join(repositoryPath, "tools/sceneviewer/scenes");
const sceneFileList = fs.readdirSync(scenesPath).filter((name) => name.endsWith(".scene3d.json"));
const slotSceneNameSet = new Set(["studio", "toon", "realistic"]);
check([...slotSceneNameSet].every((name) => sceneFileList.includes(`${name}.scene3d.json`)), "모델을 끼워 보는 씬 셋");
for (const fileName of sceneFileList) {
	const text = fs.readFileSync(path.join(scenesPath, fileName), "utf8");
	const data = parseSceneText(text);
	checkEqual(writeSceneText(data), text, `${fileName} 은 저장한 꼴 그대로`);
	checkEqual(data.objects.filter((object) => object.isSlot === true).length, slotSceneNameSet.has(fileName.replace(".scene3d.json", "")) ? 1 : 0, `${fileName} 의 빈 자리`);
}

//==============================================================================
// 7. 맞추기 셈.
//==============================================================================
const bounds = { minimum: [-10, 5, -30], maximum: [10, 45, 30] };
const largestFit = readFitTransform(bounds, 1.8, "largest");
checkNear(largestFit.scale, 0.03, 1e-12, "가장 긴 변(60)을 1.8 로");
checkNear(largestFit.translation, [0, -0.15, 0], 1e-12, "바닥 가운데가 원점");
checkNear(readFitTransform(bounds, 2, "height").scale, 0.05, 1e-12, "높이(40)를 2 로");
const cubeBounds = { minimum: [1, 1, 1], maximum: [3, 3, 3] };
const fitView = readFitView(cubeBounds, { eyePosition: [0, 0, 10], targetPosition: [0, 0, 0], upDirection: [0, 1, 0], isOrthographic: false, fieldOfView: Math.PI / 2, aspectRatio: 1, margin: 1 });
checkNear(fitView.targetPosition, [2, 2, 2], 1e-12, "보는 곳은 상자의 가운데");
checkNear(fitView.eyePosition, [2, 2, 4], 1e-12, "앞면이 화면에 꼭 차는 거리");
const wideView = readFitView(cubeBounds, { eyePosition: [0, 0, 10], targetPosition: [0, 0, 0], upDirection: [0, 1, 0], isOrthographic: true, fieldOfView: 1, aspectRatio: 0.5, margin: 1.5 });
checkNear(wideView.orthographicHeight, 6, 1e-12, "좁은 화면의 직교는 너비에 맞춘다");
const camera = new vanilla.Camera3D();
const slantView = readFitView(bounds, { eyePosition: [3, 4, 5], targetPosition: [0, 0, 0], upDirection: [0, 1, 0], isOrthographic: false, fieldOfView: 0.6, aspectRatio: 1.6, margin: 1 });
camera.setPerspective(0.6, 0.1, 1000);
camera.setAspectRatio(1.6);
camera.lookAt(slantView.eyePosition, slantView.targetPosition);
let largestCoordinate = 0;
for (const x of [bounds.minimum[0], bounds.maximum[0]]) {
	for (const y of [bounds.minimum[1], bounds.maximum[1]]) {
		for (const z of [bounds.minimum[2], bounds.maximum[2]]) {
			const clip = camera.getViewProjectionMatrix().transformPoint(x, y, z);
			largestCoordinate = Math.max(largestCoordinate, Math.abs(clip.x / clip.w), Math.abs(clip.y / clip.w));
		}
	}
}
checkNear(largestCoordinate, 1, 1e-4, "비스듬히 보아도 가장 바깥 귀가 화면 끝에 닿는다");
const fitShadow = readFitShadow({ minimum: [-1, 0, -1], maximum: [1, 2, 1] }, { minimum: [-30, 0, -30], maximum: [30, 2, 30] }, 0);
checkNear(fitShadow.focusPosition, [0, 1, 0], 1e-12, "그림자의 초점");
checkNear(fitShadow.extent, Math.sqrt(3), 1e-12, "드리우는 것을 두르는 구");
check(fitShadow.farDistance > 2 * Math.hypot(30, 1, 30), "깊이는 장면 전체");

finish("3D 씬 파일의 꼴");
