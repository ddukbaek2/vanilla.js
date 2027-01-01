//==============================================================================
// 씬 에디터 도구(tools/sceneviewer)에서 라이트맵을 바로 굽는 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/scenelightbakerunchrome.test.mjs)
// - 1. 구울 것이 없거나 파일이 없거나 읽지 못하면 까닭을 알리고 씬은 그대로다. 두 번째 UV 가 겹친 모형도 알린다.
// - 2. 명령줄 도구(tools/lightbaker.mjs)와 같은 자료를 구우면 나온 파일이 바이트까지 같다. (testdata/lightmaproom, 워커 수와 상관없이)
// - 3. 인스펙터의 단추로 굽는 동안 진행이 오르고 화면이 멈추지 않으며, 끝나면 라이트맵과 프로브가 걸린다.
// - 4. 씬과 함께 저장해 다시 열면 같은 화면이다. 되돌리면 굽기 앞이다.
// - 5. 취소하면 아무것도 걸리지 않고 다시 구울 수 있다. 굽는 동안 씬을 고치면 알리고, 다른 씬을 열면 그만둔다.
//==============================================================================
import fs from "node:fs";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { clickTreeRow, dropFiles, execute, readCanvas, readData, settle, startViewer, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

const MODEL_PATH = "tests/graphics3d/testdata/outlinedepthprobe.glb";
const SAVED_FOLDER = "/savedroom/";
const WAIT_MILLISECONDS = 500000;
const savedFileTable = {};
const { openViewer, readErrors, close } = await startViewer(savedFileTable);
const bakedFolder = new URL("./testdata/lightmaproom/", import.meta.url);

//==============================================================================
// 작은 방. (스태틱인 바닥과 붉은 벽과 공과 두 번째 UV 가 없는 모델, 구운 등 하나, 움직이는 상자 하나는 프로브를 받는다)
//==============================================================================
function composeRoomText(lightBaking, isStatic = true) {
	return JSON.stringify({
		kind: "scene3d", version: 1, colorSpace: "gamma", activeCamera: "main",
		cameras: [{ name: "main", fieldOfView: 0.8, eyePosition: [3, 3, 6], targetPosition: [-0.5, 0.8, 0] }],
		light: { sunColor: [0, 0, 0], skyColor: [0.1, 0.12, 0.16], groundColor: [0.1, 0.12, 0.16], pointLights: [{ position: [0, 2.4, 0], color: [9, 8, 6], range: 0, decay: 2, bakeMode: "baked" }] },
		objects: [
			{ name: "room", ...(isStatic ? { lightBaking: { isStatic: true } } : {}) },
			{ name: "floor", parent: "room", mesh: { type: "box", width: 6, height: 0.2, depth: 6 }, position: [0, -0.1, 0] },
			{ name: "wall", parent: "room", mesh: { type: "box", width: 0.2, height: 3, depth: 6 }, position: [-3, 1.5, 0], material: "red" },
			{ name: "ball", parent: "room", mesh: { type: "sphere", radius: 0.5 }, position: [-1, 0.5, 0] },
			{ name: "model", parent: "room", model: "models/probe.glb", position: [0.6, 0.5, -1.4] },
			{ name: "mover", mesh: { type: "box", width: 0.6, height: 0.6, depth: 0.6 }, position: [1.2, 0.5, 0.8] },
		],
		materials: [{ name: "red", type: "lit", baseColorFactor: [0.75, 0.12, 0.06] }],
		lightBaking: { texelsPerUnit: 8, sampleCount: 64, probeSampleCount: 256, lightProbes: { minimum: [-2, 0.5, -2], maximum: [2, 2.5, 2], spacing: 1 }, ...lightBaking },
	});
}

async function openRoom(page, fileName, lightBaking, isStatic) {
	await dropFiles(page, [[fileName, { text: composeRoomText(lightBaking, isStatic) }], ["probe.glb", { path: MODEL_PATH }]]);
	await waitForData(page, (data) => data.objects.length === 6);
	await settle(page);
}

const isBaking = () => !document.querySelector(".bakeBar").hidden;
const readToasts = (page) => page.evaluate(() => Array.from(document.querySelectorAll(".toastList"), (element) => element.textContent).join("\n"));

async function waitUntilBaked(page) {
	await page.waitForFunction(() => document.querySelector(".bakeBar").hidden, { timeout: WAIT_MILLISECONDS, polling: 50 });
	await settle(page);
}

//==============================================================================
// 굽기 자료를 고쳐 굽기. (고치는 함수는 자료를 받아 자료를 낸다, 이 부름에만)
//==============================================================================
async function bakeWith(page, changeText) {
	await page.evaluate((text) => {
		const scene = window.sceneViewer.getDocument().getScene();
		const lightBakeScene = scene.createLightBakeScene();
		const jsonText = JSON.stringify(new Function("data", `return ${text}`)(JSON.parse(lightBakeScene.toJsonText())));
		scene.createLightBakeScene = () => ({ toJsonText: () => jsonText });
		window.sceneViewer.executeCommand("bakeLightmap");
	}, changeText);
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
	await waitUntilBaked(page);
	await page.evaluate(() => {
		delete window.sceneViewer.getDocument().getScene().createLightBakeScene;
	});
}

function readBakedFile(page, name) {
	return page.evaluate((path) => {
		const bytes = window.sceneViewer.getDocument().getFileBytes(path);
		return bytes === null ? null : Array.from(bytes, (value) => String.fromCharCode(value)).join("");
	}, "baked/" + name).then((text) => text === null ? null : Buffer.from(text, "latin1"));
}

try {
	const page = await openViewer("?lang=en");

	// 1. 까닭 알리기.
	await openRoom(page, "plain.scene3d.json", {}, false);
	await execute(page, "bakeLightmap");
	check((await readToasts(page)).includes("No object is Lightmap Static"), "스태틱이 없다고 알린다");
	await openRoom(page, "room.scene3d.json", {});
	const plainCanvas = await readCanvas(page);
	await bakeWith(page, "{ ...data, objects: data.objects.map((object) => ({ ...object, receivesLightmap: false })), lightProbes: undefined }");
	check((await readToasts(page)).includes("No object can receive a lightmap"), "받을 물체가 없다고 알린다");
	await bakeWith(page, "{ ...data, materials: data.materials.map((material) => ({ ...material, baseColorTexture: 'textures/gone.png' })) }");
	check((await readToasts(page)).includes("is missing: textures/gone.png"), "없는 파일의 이름을 알린다");
	await page.evaluate(() => {
		const document = window.sceneViewer.getDocument();
		const getFileBytes = document.getFileBytes.bind(document);
		document.getFileBytes = (path) => path === "models/broken.glb" ? new Uint8Array([1, 2, 3, 4]) : getFileBytes(path);
	});
	await bakeWith(page, "{ ...data, meshes: [...data.meshes, { name: 'broken', file: 'models/broken.glb' }], objects: [...data.objects, { ...data.objects[0], name: 'broken', mesh: 'broken' }] }");
	check((await readToasts(page)).includes("Could not read a file needed for baking: models/broken.glb"), "읽지 못한 파일의 이름을 알린다");
	checkEqual((await readData(page)).lightmap, undefined, "못 구우면 씬은 그대로다");

	// 2. 명령줄 도구의 결과와 견주기.
	await bakeWith(page, fs.readFileSync(new URL("scene.json", bakedFolder), "utf8"));
	for (const name of ["lightmap.json", "lightmap0.ktx2", "lightmap0.png", "lightmap0_direction.png", "lightprobes.json"]) {
		const bytes = await readBakedFile(page, name);
		check(bytes !== null && bytes.equals(fs.readFileSync(new URL(name, bakedFolder))), `명령줄로 구운 것과 바이트까지 같다: ${name}`);
	}
	await execute(page, "undo");
	checkEqual((await readData(page)).lightmap, undefined, "굽기는 되돌리기 한 칸이다");
	await bakeWith(page, "{ ...data, meshes: data.meshes.map((mesh) => mesh.positions !== undefined && mesh.positions.length === 72 ? { ...mesh, uv1: Array.from({ length: 24 }, (_, index) => [[0, 0], [1, 0], [0, 1], [1, 1]][index % 4]).flat() } : mesh) }");
	check((await readToasts(page)).includes("overlapping second UVs"), "두 번째 UV 가 겹쳤다고 알린다");
	await execute(page, "undo");

	// 3. 단추로 굽기. (화면이 그려지는 수와 진행을 굽는 동안 센다)
	await clickTreeRow(page, "room");
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection([]));
	await settle(page);
	await page.evaluate(() => {
		for (const element of document.querySelectorAll(".inspectorPanel [aria-expanded=false]")) {
			element.click();
		}
	});
	await settle(page);
	const progress = await page.evaluate(async () => {
		const button = Array.from(document.querySelectorAll(".inspectorPanel button")).find((element) => element.textContent.trim() === "Bake Lightmap");
		button.click();
		const textSet = new Set();
		let frameCount = 0;
		while (frameCount < 2 || !document.querySelector(".bakeBar").hidden) {
			await new Promise((resolve) => requestAnimationFrame(resolve));
			++frameCount;
			if (!document.querySelector(".bakeBar").hidden) {
				textSet.add(document.querySelector(".bakeText").textContent);
			}
		}
		return { textList: Array.from(textSet), frameCount: frameCount };
	});
	await settle(page);
	check(progress.textList.length > 2 && progress.textList.every((text) => /^Baking Lightmap \d+%$/.test(text)), `진행이 오른다: ${progress.textList.length} 가지`);
	check(progress.frameCount > 5, `굽는 동안 화면이 돈다: ${progress.frameCount}`);
	const baked = await readData(page);
	checkEqual(`${baked.lightmap} ${baked.lightProbes}`, "baked/lightmap.json baked/lightprobes.json", "라이트맵과 프로브가 걸린다");
	checkEqual(await page.evaluate(() => window.sceneViewer.getDocument().getScene().getSettings("lightmap")), "baked/lightmap.json", "엔진의 씬에도 걸린다");
	check((await readToasts(page)).includes("Lightmap baked: 1 maps, 75 probes"), "구운 수를 알린다");
	const bakedCanvas = await readCanvas(page);
	check(bakedCanvas !== plainCanvas, "구운 빛이 보인다");

	// 4. 저장하고 다시 열기.
	await page.evaluate(() => {
		window.showDirectoryPicker = undefined; // 폴더를 고르지 못하는 브라우저는 파일마다 내려받는다.
		window.downloadList.length = 0;
	});
	await execute(page, "saveFolder");
	const savedList = await page.evaluate(() => Promise.all(window.downloadList.map(async ({ name, blob }) => [name, Array.from(new Uint8Array(await blob.arrayBuffer()), (value) => String.fromCharCode(value)).join("")])));
	checkEqual(savedList.map(([name]) => name).sort().join(), "lightmap.json,lightmap0.ktx2,lightmap0.png,lightmap0_direction.png,lightprobes.json,models_probe.glb.lightmap.glb,probe.glb,room.scene3d.json", "구운 파일이 씬과 함께 나간다");
	for (const [name, text] of savedList) {
		savedFileTable[SAVED_FOLDER + (name.endsWith(".scene3d.json") ? "" : name === "probe.glb" ? "models/" : "baked/") + name] = Buffer.from(text, "latin1");
	}
	const reopenedPage = await openViewer(`?lang=en&scene=../..${SAVED_FOLDER}room.scene3d.json`);
	await waitForStatus(reopenedPage, "Ready");
	await execute(reopenedPage, "toggleViewMode"); // 주소로 열면 보기다. 화면의 크기가 같게 편집으로 돌린다.
	checkEqual((await readData(reopenedPage)).lightmap, "baked/lightmap.json", "다시 연 씬에 라이트맵이 걸려 있다");
	check(await readCanvas(reopenedPage) === bakedCanvas, "다시 연 화면이 같다");
	await reopenedPage.close();
	await execute(page, "undo");
	checkEqual((await readData(page)).lightmap, undefined, "되돌리면 굽기 앞이다");
	check(await readCanvas(page) === plainCanvas, "되돌린 화면이 굽기 앞과 같다");
	await execute(page, "redo");
	check(await readCanvas(page) === bakedCanvas, "다시 하면 구운 화면이다");
	await execute(page, "undo");

	// 5. 취소, 굽는 사이에 고치기, 다른 씬 열기.
	const secondPage = await openViewer("?lang=en"); // 앞 씬은 고친 것이라 다른 씬을 열면 묻는다.
	await openRoom(secondPage, "slow.scene3d.json", { texelsPerUnit: 24, sampleCount: 8192 });
	const startBake = async () => {
		await execute(secondPage, "bakeLightmap");
		await secondPage.waitForFunction(() => !document.querySelector(".bakeBar").hidden && /[1-9]\d*%/.test(document.querySelector(".bakeText").textContent), { timeout: WAIT_MILLISECONDS });
	};
	await startBake();
	await secondPage.evaluate(() => document.querySelector(".bakeBar button").click());
	await waitUntilBaked(secondPage);
	checkEqual((await readData(secondPage)).lightmap, undefined, "취소하면 걸리지 않는다");
	await startBake();
	await dropFiles(secondPage, [["quick.scene3d.json", { text: composeRoomText({ sampleCount: 1024 }) }], ["probe.glb", { path: MODEL_PATH }]]);
	await waitForData(secondPage, (data) => data.lightBaking.sampleCount === 1024);
	check(!await secondPage.evaluate(isBaking), "다른 씬을 열면 그만둔다");
	checkEqual((await readData(secondPage)).lightmap, undefined, "앞 씬의 굽기가 걸리지 않는다");
	await secondPage.evaluate(() => {
		window.sceneViewer.executeCommand("bakeLightmap");
	});
	await secondPage.waitForFunction(isBaking, { timeout: WAIT_MILLISECONDS });
	await secondPage.evaluate(() => {
		const document = window.sceneViewer.getDocument();
		const data = document.getData();
		document.change("rename", { ...data, objects: data.objects.map((object) => object.name === "ball" ? { ...object, position: [1, 0.5, 0] } : object) });
	});
	await waitUntilBaked(secondPage);
	const edited = await readData(secondPage);
	checkEqual(`${edited.lightmap} ${edited.objects.find((object) => object.name === "ball").position.join()}`, "baked/lightmap.json 1,0.5,0", "굽는 사이에 고친 것은 남고 라이트맵이 걸린다");
	check((await readToasts(secondPage)).includes("the scene changed while baking"), "씬이 바뀌었다고 알린다");
	checkEqual(readErrors(), "", "페이지 오류");
}
finally {
	await close();
}
finish("씬 에디터에서 라이트맵 바로 굽기");
