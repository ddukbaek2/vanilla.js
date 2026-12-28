//==============================================================================
// 씬 에디터 도구(tools/sceneviewer)의 고치는 일의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/sceneeditorchrome.test.mjs)
// - 1. 시작 화면과 시작 틀.
// - 2. 도형을 끌어다 놓기, 옮기기와 돌리기와 크기 손잡이, 되돌리기와 다시 하기, 복제, 이어 복제, Alt 끌기 복제, 바닥에 놓기.
// - 3. 하이어라키: 고르기, 여럿 고르기, 묶기, 이름 바꾸기, 끌어서 부모 바꾸기, 숨기기, 잠그기.
// - 4. 애셋: 같은 모델 여러 번, 재질을 끌어다 입히기, 점광과 카메라, FBX 와 텍스처.
// - 5. 저장: 고른 파일에 덮어쓰기, 저장하지 않은 채 새로 만들 때 묻기, 다시 열면 글과 화면이 바이트까지 같다.
// - 6. 물체가 많을 때: 놓거나 화면에서 고른 것의 줄이 하이어라키에 보이고(접힌 부모는 펴고), 꼭짓점 붙기와 크기를 격자 칸으로.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { createPatternPng, createTestFbx } from "./fbxfixture.mjs";
import { clickTreeRow, downloadSceneText, dropFiles, execute, FOX_PATH, readCanvas, readData, readTreeRow, settle, startViewer, typeNumber, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

const { openViewer, readErrors, close } = await startViewer();
const TOLERANCE = 0.001;

//==============================================================================
// 물체와 고른 것 읽기.
//==============================================================================
async function readObject(page, name) {
	return (await readData(page)).objects.find((object) => object.name === name);
}

function readSelection(page) {
	return page.evaluate(() => window.sceneViewer.getDocument().getSelection());
}

//==============================================================================
// 월드의 점이 보이는 창의 점.
//==============================================================================
function projectPoint(page, point) {
	return page.evaluate(([x, y, z]) => {
		const viewport = window.sceneViewer.getViewport();
		const { viewProjection, width, height } = viewport.getFrame();
		const rect = viewport.getElement().getBoundingClientRect();
		const read = (row) => viewProjection[row] * x + viewProjection[row + 4] * y + viewProjection[row + 8] * z + viewProjection[row + 12];
		return [rect.left + (read(0) / read(3) + 1) * 0.5 * width, rect.top + (1 - read(1) / read(3)) * 0.5 * height];
	}, point);
}

//==============================================================================
// 끌기. (끄는 동안 화면이 따라 그려지게 마디마다 옮긴다)
//==============================================================================
async function drag(page, from, to, { key = null, release = true } = {}) {
	await page.mouse.move(...from);
	await settle(page);
	if (key !== null) {
		await page.keyboard.down(key);
	}
	await page.mouse.down();
	await page.mouse.move((from[0] * 4 + to[0]) / 5, (from[1] * 4 + to[1]) / 5, { steps: 4 });
	await page.mouse.move(...to, { steps: 10 });
	await settle(page);
	if (release) {
		await page.mouse.up();
	}
	if (key !== null) {
		await page.keyboard.up(key);
	}
	await settle(page);
}

//==============================================================================
// 축 손잡이를 그 축으로 끌기.
//==============================================================================
async function dragHandle(page, axis, length, options) {
	const pivot = await page.evaluate(() => window.sceneViewer.getViewport().readPivotPlacement().position);
	const center = await projectPoint(page, pivot);
	const end = await projectPoint(page, pivot.map((value, index) => value + (index === axis ? 0.1 : 0)));
	const distance = Math.hypot(end[0] - center[0], end[1] - center[1]);
	const unit = [(end[0] - center[0]) / distance, (end[1] - center[1]) / distance];
	const tip = [center[0] + unit[0] * 80, center[1] + unit[1] * 80];
	await drag(page, tip, [tip[0] + unit[0] * length, tip[1] + unit[1] * length], options);
}

function readCard(page, text) {
	return page.evaluate((cardText) => {
		const card = Array.from(document.querySelectorAll(".assetCard")).find((element) => element.textContent === cardText);
		const rect = card.getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + 30];
	}, text);
}

async function pressKeys(page, ...keyList) {
	const modifierList = keyList.slice(0, -1);
	for (const key of modifierList) {
		await page.keyboard.down(key);
	}
	await page.keyboard.press(keyList[keyList.length - 1]);
	for (const key of modifierList.reverse()) {
		await page.keyboard.up(key);
	}
	await settle(page);
}

try {
	//==============================================================================
	// 1. 시작 화면.
	//==============================================================================
	const page = await openViewer("?lang=en");
	await waitForStatus(page, "Ready");
	check(await page.evaluate(() => !document.querySelector(".startPanel").hidden && window.sceneViewer.isEditing()), "꼬리 없이 열면 편집이고 시작 화면이 선다");
	check((await readData(page)).objects.length > 50, "시작 화면 뒤에 예시 장면이 있다");
	checkEqual(await page.evaluate(() => document.querySelectorAll(".startPanel .templateCard").length), 6, "시작 틀의 수");
	await page.click(".startPanel .templateCard");
	await waitForData(page, (data) => data.name === undefined && data.objects.length === 0);
	check(await page.evaluate(() => document.querySelector(".startPanel").hidden), "고르면 시작 화면이 물러난다");

	//==============================================================================
	// 2. 놓기와 손잡이.
	//==============================================================================
	const viewportCenter = await page.evaluate(() => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + rect.height / 2];
	});
	await drag(page, await readCard(page, "Cube"), [viewportCenter[0] - 60, viewportCenter[1] + 40]);
	const placed = await readObject(page, "box");
	check(placed !== undefined && Math.abs(placed.position[1] - 0.5) < TOLERANCE, "끌어다 놓은 상자가 바닥에 선다: " + JSON.stringify(placed));
	await dragHandle(page, 0, 90);
	const moved = await readObject(page, "box");
	check(moved.position[0] > placed.position[0] + 0.2 && moved.position[1] === placed.position[1] && moved.position[2] === placed.position[2], `X 손잡이는 X 로만 옮긴다: ${placed.position} → ${moved.position}`);
	await pressKeys(page, "Control", "KeyZ");
	checkEqual(JSON.stringify((await readObject(page, "box")).position), JSON.stringify(placed.position), "되돌리기");
	await pressKeys(page, "Control", "Shift", "KeyZ");
	checkEqual(JSON.stringify((await readObject(page, "box")).position), JSON.stringify(moved.position), "다시 하기");
	await page.evaluate(() => window.sceneViewer.changeSnap({ isMoveSnapped: true, moveStep: 0.5, isRotateSnapped: true, rotateStep: 15 }));
	await dragHandle(page, 2, 60);
	const snapped = await readObject(page, "box");
	check(Math.abs(snapped.position[2] / 0.5 - Math.round(snapped.position[2] / 0.5)) < TOLERANCE || Math.abs((snapped.position[2] - moved.position[2]) / 0.5 - Math.round((snapped.position[2] - moved.position[2]) / 0.5)) < TOLERANCE, `격자 칸에 붙는다: ${moved.position} → ${snapped.position}`);
	await pressKeys(page, "KeyE");
	const boxCenter = await projectPoint(page, snapped.position);
	await drag(page, [boxCenter[0] + 96, boxCenter[1]], [boxCenter[0] + 40, boxCenter[1] + 88]);
	const rotated = await readObject(page, "box");
	const angle = rotated.rotation !== undefined ? 2 * Math.acos(Math.min(1, Math.abs(rotated.rotation[3]))) * 180 / Math.PI : 0;
	check(angle > 10 && Math.abs(angle / 15 - Math.round(angle / 15)) < 0.01, "돌리기 손잡이는 각도 칸에 붙는다: " + angle);
	await execute(page, "undo");
	await page.evaluate(() => window.sceneViewer.changeSnap({ isMoveSnapped: false, isRotateSnapped: false }));
	await pressKeys(page, "KeyR");
	await dragHandle(page, 1, 60);
	const scaled = await readObject(page, "box");
	check(scaled.scale !== undefined && scaled.scale[1] > 1.1 && scaled.scale[0] === 1 && scaled.scale[2] === 1, "크기 손잡이: " + JSON.stringify(scaled.scale));
	await execute(page, "undo");
	await pressKeys(page, "KeyW");
	await pressKeys(page, "Control", "KeyD");
	checkEqual((await readSelection(page)).join(), "object:box 2", "복제한 것이 골라진다");
	await dragHandle(page, 2, 110);
	await pressKeys(page, "Control", "Shift", "KeyD");
	const [first, second, third] = (await readData(page)).objects.map((object) => object.position);
	check(Math.abs(second[2] - first[2]) > 0.3 && Math.abs(third[2] - second[2] - (second[2] - first[2])) < TOLERANCE, `같은 간격으로 이어 복제: ${first} | ${second} | ${third}`);
	await dragHandle(page, 1, 50, { key: "Alt" });
	check((await readObject(page, "box 4")).position[1] > third[1] + 0.1 && (await readObject(page, "box 3")).position[1] === third[1], "Alt 를 누르고 끌면 복제해 옮긴다");
	await pressKeys(page, "End");
	check(Math.abs((await readObject(page, "box 4")).position[1] - 1.5) < TOLERANCE, "바닥에 놓기는 아래 물체 위에 세운다");

	//==============================================================================
	// 3. 고르기와 하이어라키.
	//==============================================================================
	await pressKeys(page, "Escape");
	await page.mouse.click(...await projectPoint(page, (await readObject(page, "box 4")).position));
	await settle(page);
	checkEqual((await readSelection(page)).join(), "object:box 4", "화면에서 눌러 고른다");
	await pressKeys(page, "Escape");
	checkEqual((await readSelection(page)).length, 0, "Esc 로 푼다");
	await execute(page, "selectAll");
	await pressKeys(page, "Control", "KeyG");
	checkEqual((await readData(page)).objects.filter((object) => object.parent === "group").length, 4, "묶기");
	await dragHandle(page, 0, 60);
	const childPosition = (await readObject(page, "box")).position;
	await dragHandle(page, 0, 40);
	checkEqual(JSON.stringify((await readObject(page, "box")).position), JSON.stringify(childPosition), "묶음을 옮기면 자식의 자리는 그대로다");
	await pressKeys(page, "F2");
	await page.keyboard.type("wall");
	await pressKeys(page, "Enter");
	checkEqual((await readObject(page, "box")).parent, "wall", "이름을 바꾸면 자식의 부모도 바뀐다");
	await clickTreeRow(page, "box");
	await page.keyboard.down("Shift");
	await clickTreeRow(page, "box 3");
	await page.keyboard.up("Shift");
	checkEqual((await readSelection(page)).length, 3, "Shift 로 여럿 고르기");
	await pressKeys(page, "KeyH");
	checkEqual((await readData(page)).objects.filter((object) => object.isVisible === false).length, 3, "숨기기");
	await execute(page, "undo");
	const lastRow = await readTreeRow(page, "box 4");
	await drag(page, [lastRow.x, lastRow.y], [lastRow.x, lastRow.y + 160]);
	checkEqual((await readObject(page, "box 4")).parent, undefined, "빈 곳에 끌어 놓으면 부모에서 나온다");
	await clickTreeRow(page, "box");
	await execute(page, "lock");
	await execute(page, "selectAll");
	check(!(await readSelection(page)).includes("object:box"), "잠근 것은 모두 고르기에서 빠진다");
	check((await readData(page)).objects.find((object) => object.name === "box").editor.isLocked, "잠금은 모르는 칸으로 문서에 남는다");
	await clickTreeRow(page, "box");
	await execute(page, "unlock");
	checkEqual((await readObject(page, "box")).editor, undefined, "풀면 칸이 없어진다");

	//==============================================================================
	// 4. 애셋.
	//==============================================================================
	await dropFiles(page, [["fox.glb", { path: FOX_PATH }]], [0.3, 0.7]);
	await waitForData(page, (data) => data.objects.some((object) => object.name === "fox"));
	await waitForStatus(page, "Ready");
	const fox = await readObject(page, "fox");
	check(fox.model === "fox.glb" && fox.animation.clip === "Survey" && fox.scale[0] === 0.01, "모델을 놓으면 단위를 맞춰 새 물체가 된다: " + JSON.stringify(fox));
	await page.waitForFunction(() => Array.from(document.querySelectorAll(".assetCard")).some((element) => element.textContent === "fox.glb" && element.querySelector("img") !== null), { timeout: 60000 });
	await drag(page, await readCard(page, "fox.glb"), [viewportCenter[0] + 160, viewportCenter[1] + 90]);
	checkEqual((await readData(page)).objects.filter((object) => object.model === "fox.glb").length, 2, "같은 모델을 여러 번 놓는다");
	await dropFiles(page, [["part.fbx", { bytes: Array.from(createTestFbx()) }], ["pattern.png", { bytes: Array.from(createPatternPng()) }]], [0.6, 0.35]);
	await waitForData(page, (data) => data.objects.some((object) => object.model === "part.fbx"));
	await waitForStatus(page, "Ready");
	checkEqual(await page.evaluate(() => window.sceneViewer.getDocument().readModelWarnings().size), 0, "FBX 가 함께 놓은 텍스처를 찾는다");
	await pressKeys(page, "Escape");
	await page.evaluate(() => Array.from(document.querySelectorAll(".assetPanel .tab")).find((element) => element.textContent === "Materials").click());
	await execute(page, "newMaterial");
	await typeNumber(page, "Metallic", "0.8");
	checkEqual((await readData(page)).materials.find((material) => material.name === "material").metallicFactor, 0.8, "재질의 칸");
	const wallPosition = (await readObject(page, "wall")).position;
	const boxLocal = (await readObject(page, "box")).position;
	await drag(page, await readCard(page, "material"), await projectPoint(page, boxLocal.map((value, axis) => value + wallPosition[axis])));
	checkEqual((await readData(page)).objects.filter((object) => object.material === "material").length, 1, "재질을 끌어다 물체에 입힌다");
	await page.evaluate(() => Array.from(document.querySelectorAll(".assetPanel .tab")).find((element) => element.textContent === "Primitives & Lights").click());
	await settle(page);
	await drag(page, await readCard(page, "Point Light"), [viewportCenter[0] + 40, viewportCenter[1] + 60]);
	check((await readData(page)).light.pointLights[0].position[1] > 1, "점광은 바닥에서 띄워 놓는다");
	await execute(page, "cameraFromView");
	checkEqual((await readData(page)).cameras.length, 2, "지금 보는 자리를 카메라로 담는다");
	await pressKeys(page, "Escape");
	await clickTreeRow(page, "Directional Light (Sun)");
	await typeNumber(page, "Elevation", "35");
	const sunDirection = (await readData(page)).light.sunDirection;
	check(Math.abs(Math.asin(-sunDirection[1] / Math.hypot(...sunDirection)) * 180 / Math.PI - 35) < 0.1, "해의 높이: " + sunDirection);

	//==============================================================================
	// 5. 저장과 다시 열기.
	//==============================================================================
	await execute(page, "togglePlaying");
	await page.evaluate(() => {
		// 애니메이션이 있는 물체를 모두 멈춘다. (다시 열었을 때와 같은 자세로 견준다)
		const sceneDocument = window.sceneViewer.getDocument();
		const data = sceneDocument.getData();
		sceneDocument.change("isPlaying", { ...data, objects: data.objects.map((object) => object.animation !== undefined ? { ...object, animation: { clip: object.animation.clip, isPlaying: false, time: 0.4 } } : object) });
		window.writtenList = [];
		window.showSaveFilePicker = async () => ({ name: "map.scene3d.json", createWritable: async () => ({ write: async (contents) => window.writtenList.push(contents), close: async () => {} }) });
	});
	await pressKeys(page, "Control", "KeyS");
	await waitForStatus(page, "Saved to map.scene3d.json");
	check(await page.evaluate(() => !window.sceneViewer.getDocument().isDirty() && window.sceneViewer.readSceneName() === "map"), "저장하면 깨끗해지고 이름이 바뀐다");
	await execute(page, "toggleGrid");
	await clickTreeRow(page, "box 2");
	await page.evaluate(() => document.activeElement.blur()); // 목록에서는 화살표가 줄을 옮긴다.
	await pressKeys(page, "ArrowRight");
	check(await page.evaluate(() => window.sceneViewer.getDocument().isDirty()), "고치면 저장 안 함이 된다");
	await pressKeys(page, "Control", "KeyS");
	await page.waitForFunction(() => window.writtenList.length === 2, { timeout: 60000 });
	const saved = await downloadSceneText(page);
	checkEqual(await page.evaluate(() => window.writtenList[1]), saved.text, "두 번째 저장은 같은 파일에 덮어쓴다");
	await execute(page, "lookThrough", "camera");
	const savedImage = await readCanvas(page);
	await clickTreeRow(page, "box 2");
	await pressKeys(page, "Delete");
	await page.evaluate(() => {
		window.sceneViewer.executeCommand("newFromTemplate", "studio");
	});
	await page.waitForFunction(() => document.querySelector("dialog[open]") !== null, { timeout: 60000 });
	check((await page.evaluate(() => document.querySelector("dialog[open]").innerText)).includes("Don't Save"), "저장하지 않은 고치기가 있으면 묻는다");
	await page.evaluate(() => Array.from(document.querySelectorAll("dialog[open] button")).find((element) => element.textContent === "Don't Save").click());
	await waitForData(page, (data) => data.objects.length === 1 && data.objects[0].name === "floor");
	await dropFiles(page, [["map.scene3d.json", { text: saved.text }]]);
	await waitForData(page, (data) => data.objects.length > 5);
	await waitForStatus(page, "Ready");
	checkEqual((await downloadSceneText(page)).text, saved.text, "다시 연 글이 바이트까지 같다");
	await execute(page, "lookThrough", "camera");
	check(await readCanvas(page) === savedImage, "다시 연 화면이 바이트까지 같다");

	//==============================================================================
	// 6. 하이어라키의 줄 보이기와 꼭짓점 붙기.
	//==============================================================================
	await execute(page, "freeView");
	await page.evaluate(() => {
		const sceneDocument = window.sceneViewer.getDocument();
		const partList = Array.from({ length: 60 }, (_, index) => ({ name: "part " + index, parent: "holder", mesh: { type: "box" }, position: [index % 10 * 2 - 9, 0.5, Math.floor(index / 10) * 2 - 5] }));
		sceneDocument.change("add", { ...sceneDocument.getData(), objects: [{ name: "holder" }, ...partList] });
	});
	await execute(page, "frameAll");
	const isRowInside = (name) => page.evaluate((rowName) => {
		const row = Array.from(document.querySelectorAll(".treeRow.isSelected")).find((element) => element.querySelector(".treeName").textContent === rowName);
		const box = document.querySelector(".treeScroll").getBoundingClientRect();
		const rect = row !== undefined ? row.getBoundingClientRect() : null;
		return rect !== null && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
	}, name);
	await page.click('.treeRow[data-id="object:holder"] .treeFold');
	await settle(page);
	check(await page.evaluate(() => document.querySelector('.treeRow[data-id="object:part 0"]') === null), "부모를 접는다");
	await page.mouse.click(...await projectPoint(page, (await readObject(page, "part 55")).position));
	await settle(page);
	checkEqual((await readSelection(page)).join(), "object:part 55", "먼 물체를 화면에서 고른다");
	check(await isRowInside("part 55"), "화면에서 고르면 접힌 부모를 펴고 그 줄까지 굴린다");
	await page.evaluate(() => { document.querySelector(".treeScroll").scrollTop = 0; });
	await settle(page);
	await drag(page, await readCard(page, "Sphere"), viewportCenter);
	check(await isRowInside("sphere"), "놓은 물체의 줄이 보인다");
	await clickTreeRow(page, "sphere");
	await pressKeys(page, "Delete");
	await page.evaluate(() => {
		const sceneDocument = window.sceneViewer.getDocument();
		sceneDocument.change("add", { ...sceneDocument.getData(), objects: [{ name: "left", mesh: { type: "box", width: 2 }, position: [0, 0.5, 0] }, { name: "right", mesh: { type: "box" }, position: [2.37, 0.5, 0.21] }] }, { selection: ["object:right"] });
	});
	await execute(page, "frameAll");
	await drag(page, await projectPoint(page, [1.87, 1, 0.71]), await projectPoint(page, [1, 1, 0.5]), { key: "v" });
	const joined = (await readObject(page, "right")).position;
	check([1.5, 0.5, 0].every((value, axis) => Math.abs(joined[axis] - value) < TOLERANCE), "V 를 누르고 끌면 꼭짓점끼리 꼭 붙는다: " + joined);
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:left"]));
	await execute(page, "useSizeAsGrid");
	checkEqual(await page.evaluate(() => window.sceneViewer.getViewport().getSnapSettings().moveStep), 2, "고른 것의 크기를 격자 칸으로");
	await page.close();
	checkEqual(readErrors(), "", "페이지 오류");
}
finally {
	await close();
}

finish("씬 에디터의 고치는 일");
