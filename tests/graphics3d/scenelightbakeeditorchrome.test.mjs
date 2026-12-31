//==============================================================================
// 씬 에디터 도구(tools/sceneviewer)의 라이트맵 굽기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/scenelightbakeeditorchrome.test.mjs)
// - 1. 인스펙터의 칸: 물체의 스태틱(부모를 따름, 켬, 끔)과 크기 배율, 씬의 굽는 설정과 프로브 상자.
// - 2. 굽기 자료 저장: 스태틱인 물체만 들고, 문서에 적은 설정이 실린다. 스태틱이 없으면 알리고 내려받지 않는다.
// - 3. 구운 것 불러오기: 고른 파일이 baked 폴더로 들고 라이트맵과 프로브가 걸린다. 되돌리기와 빼기, lightmap.json 이 빠진 때.
// - 4. 같은 이름의 폴더로 다시 구운 것을 불러오면 화면도 새것으로 바뀐다.
// - 5. 라이트맵이 걸린 물체를 복제하면 사본은 구운 것 없이 놓이고, 굽기 자료를 다시 저장할 수 있다.
//==============================================================================
import fs from "node:fs";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { clickTreeRow, dropFiles, execute, readData, settle, startViewer, typeNumber, waitForData } from "./sceneviewerpage.mjs";

const { openViewer, readErrors, close } = await startViewer();
const bakedFolder = new URL("./testdata/lightmaproom/", import.meta.url);
const room = JSON.parse(fs.readFileSync(new URL("room.json", bakedFolder), "utf8"));

//==============================================================================
// 라이트맵 시험의 방을 빈 물체 하나에 단 씬. (구운 것은 물체의 이름으로 걸린다)
//==============================================================================
function composeRoomText() {
	return JSON.stringify({
		kind: "scene3d", version: 1, colorSpace: "gamma",
		light: { sunColor: [0, 0, 0], skyColor: room.skyColor, groundColor: room.skyColor, pointLights: room.lights.map((light) => ({ ...light, decay: 2, range: 0, bakeMode: "baked" })) },
		objects: [{ name: "room" }, ...room.objects.map((object) => {
			if (object.radius !== undefined) {
				return { name: object.name, parent: "room", mesh: { type: "sphere", radius: object.radius }, position: object.center };
			}
			const size = [0, 1, 2].map((axis) => object.maximum[axis] - object.minimum[axis]);
			return { name: object.name, parent: "room", mesh: { type: "box", width: size[0], height: size[1], depth: size[2] }, position: [0, 1, 2].map((axis) => (object.minimum[axis] + object.maximum[axis]) / 2) };
		})],
	});
}

async function openSections(page) {
	await page.evaluate(() => {
		for (const element of document.querySelectorAll(".inspectorPanel [aria-expanded=false]")) {
			element.click();
		}
	});
	await settle(page);
}

async function choose(page, rowName, text) {
	await page.evaluate((name) => {
		const row = Array.from(document.querySelectorAll(`.inspectorPanel [data-row="${name}"]`)).find((element) => !element.hidden);
		row.scrollIntoView({ block: "center" });
		row.querySelector(".selectField").click();
	}, rowName);
	await page.evaluate((itemText) => Array.from(document.querySelectorAll("[role=option], [role=menuitem], [role=menuitemradio], .menuItem")).find((element) => element.textContent.trim() === itemText).click(), text);
	await settle(page);
}

async function toggle(page, rowName) {
	await page.evaluate((name) => Array.from(document.querySelectorAll(`.inspectorPanel [data-row="${name}"]`)).find((element) => !element.hidden).querySelector(".toggleField").click(), rowName);
	await settle(page);
}

//==============================================================================
// 내려받은 굽기 자료. (내려받지 않았으면 null)
//==============================================================================
async function saveLightBake(page) {
	const previousCount = await page.evaluate(() => window.downloadList.length);
	await execute(page, "saveLightBake");
	return page.evaluate(async (count) => window.downloadList.length > count ? JSON.parse(await window.downloadList[window.downloadList.length - 1].blob.text()) : null, previousCount);
}

//==============================================================================
// 고르는 창에 파일을 주고 구운 것 불러오기.
//==============================================================================
async function loadLightmap(page, nameList) {
	await page.evaluate((fileList) => {
		window.showOpenFilePicker = async () => fileList.map(({ name, text }) => ({ getFile: async () => new File([Uint8Array.from(atob(text), (character) => character.charCodeAt(0))], name) }));
		window.sceneViewer.executeCommand("loadLightmap");
	}, nameList.map((name) => ({ name: name, text: fs.readFileSync(new URL(name, bakedFolder)).toString("base64") })));
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
	await settle(page);
}

const readToasts = (page) => page.evaluate(() => Array.from(document.querySelectorAll(".toastList"), (element) => element.textContent).join("\n"));

try {
	const page = await openViewer("?lang=en");
	await dropFiles(page, [["room.scene3d.json", { text: composeRoomText() }]]);
	await waitForData(page, (data) => data.objects.length > 3 && data.objects[0].name === "room");

	// 1, 2. 스태틱이 없으면 내려받지 않고, 부모를 켜면 딸린 물체가 모두 든다.
	checkEqual(await saveLightBake(page), null, "스태틱이 없으면 내려받지 않는다");
	check((await readToasts(page)).includes("No object is Lightmap Static"), "스태틱이 없다고 알린다");
	await clickTreeRow(page, "room");
	await openSections(page);
	await choose(page, "isLightmapStatic", "On");
	await clickTreeRow(page, "floor");
	await openSections(page);
	await typeNumber(page, "Scale in Lightmap", "2");
	await clickTreeRow(page, "ceiling");
	await openSections(page);
	await choose(page, "isLightmapStatic", "Off");
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection([]));
	await settle(page);
	await openSections(page);
	await typeNumber(page, "Texels per Meter", "8");
	await toggle(page, "hasBakedProbes");
	await toggle(page, "isLightmapDirectional");
	const data = await readData(page);
	checkEqual(JSON.stringify(data.lightBaking), '{"texelsPerUnit":8,"lightProbes":{"minimum":[-5,0.5,-5],"maximum":[5,3.5,5],"spacing":2},"isDirectional":false}', "씬의 굽는 설정");
	const bake = await saveLightBake(page);
	checkEqual(bake.objects.map((object) => object.name).join(), room.objects.map((object) => object.name).filter((name) => name !== "ceiling").join(), "스태틱인 물체만 든다");
	checkEqual(bake.objects.find((object) => object.name === "floor").lightmapScale, 2, "크기 배율");
	checkEqual(JSON.stringify(bake.settings), '{"texelsPerUnit":8,"isDirectional":false}', "굽는 설정이 실린다");
	checkEqual(bake.lightProbes.spacing.join(), "2,2,2", "프로브의 간격");
	checkEqual(bake.lights.length, room.lights.length, "빛");

	// 3. 구운 것 불러오기.
	await loadLightmap(page, ["lightmap0.ktx2"]);
	check((await readToasts(page)).includes("lightmap.json is missing"), "lightmap.json 이 빠졌다고 알린다");
	checkEqual((await readData(page)).lightmap, undefined, "빠진 채로는 걸지 않는다");
	await loadLightmap(page, ["lightmap.json", "lightmap0.ktx2", "lightmap0.png", "lightmap0_direction.png", "lightprobes.json"]);
	const loaded = await readData(page);
	checkEqual(`${loaded.lightmap} ${loaded.lightProbes}`, "baked/lightmap.json baked/lightprobes.json", "라이트맵과 프로브가 걸린다");
	const applied = await page.evaluate(() => window.sceneViewer.getDocument().getScene().getSettings("lightmap"));
	checkEqual(applied, "baked/lightmap.json", "엔진의 씬에도 걸린다");
	await execute(page, "removeLightmap");
	const removed = await readData(page);
	checkEqual(`${removed.lightmap} ${removed.lightProbes}`, "undefined undefined", "라이트맵 빼기");
	await execute(page, "undo");
	checkEqual((await readData(page)).lightmap, "baked/lightmap.json", "되돌리기");

	// 4. 다시 구워 같은 이름으로 불러오면 엔진도 새 것을 쓴다. (둘째 것은 아무 물체도 라이트맵을 받지 않는다)
	const readScreen = async () => Buffer.from(await (await page.$("canvas")).screenshot()).toString("base64");
	const firstScreen = await readScreen();
	await page.evaluate((text) => {
		const table = JSON.parse(text);
		window.showOpenFilePicker = async () => [{ getFile: async () => new File([JSON.stringify({ ...table, objects: [] })], "lightmap.json") }];
		window.sceneViewer.executeCommand("loadLightmap");
	}, fs.readFileSync(new URL("lightmap.json", bakedFolder), "utf8"));
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
	await settle(page);
	check(await readScreen() !== firstScreen, "다시 구운 라이트맵이 화면에 걸린다");
	await execute(page, "undo");
	await settle(page);
	check(await readScreen() === firstScreen, "되돌리면 앞의 라이트맵이다");

	// 5. 구운 이름이 적힌 물체를 복제해도 이름이 겹치지 않는다.
	await page.evaluate(() => {
		const document = window.sceneViewer.getDocument();
		const data = document.getData();
		document.change("rename", { ...data, objects: data.objects.map((object) => object.name === "floor" ? { ...object, lightmapName: "floor" } : object) });
	});
	await settle(page);
	await clickTreeRow(page, "floor");
	await execute(page, "duplicate");
	await settle(page);
	const copies = (await readData(page)).objects.filter((object) => object.name.startsWith("floor"));
	checkEqual(copies.map((object) => String(object.lightmapName)).join(), "floor,undefined", "사본은 구울 때의 이름을 잇지 않는다");
	checkEqual((await saveLightBake(page)).objects.filter((object) => object.name.startsWith("floor")).length, 2, "복제한 뒤의 굽기 자료");
	checkEqual(readErrors(), "", "페이지 오류");
}
finally {
	await close();
}
finish("씬 에디터의 라이트맵 굽기");
