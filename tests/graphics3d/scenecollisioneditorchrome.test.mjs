//==============================================================================
// 씬 에디터 도구(tools/sceneviewer)의 충돌, 길 찾기, 걸어 보기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/scenecollisioneditorchrome.test.mjs)
// - 1. 새로 놓은 도형의 충돌, 인스펙터의 칸(종류, 크기 맞춤, 트리거), 지을 수 없는 충돌의 까닭.
// - 2. 겹쳐 보기: 켜면 선이 그려지고, 끄면 화면이 바이트까지 그대로다.
// - 3. 굽기: 씬 파일의 칸과 구운 파일, 되돌리기, 낡음, 다시 굽기, 굽는 동안 고치기, 구역.
// - 4. 저장하고 다시 열기: 구운 파일이 씬과 함께 나가고, 다시 읽으면 굽지 않고 최신이다.
// - 5. 걸어 보기: 땅에 붙어 걷고 벽을 뚫지 않고, 나오면 시점이 그대로다.
// - 6. 폴리지: 나무 줄기의 충돌이 종류를 더해도 남는다.
// - 7. 충돌 칸이 없는 옛 씬 파일은 글이 그대로다.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { clickTreeRow, downloadSceneText, drag, dropFiles, execute, readCard, readData, readObject, settle, startViewer, typeNumber, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

const { openViewer, readErrors, close } = await startViewer();
const GROUND_TOP = 0.5;
const WALL_FACE = -5.5; // 벽의 앞면. (z)

//==============================================================================
// 벽이 선 바닥.
//==============================================================================
function composeSceneText(withCollider) {
	const collider = withCollider ? { collider: {} } : {};
	return JSON.stringify({
		kind: "scene3d", version: 1, colorSpace: "linear",
		objects: [
			{ name: "ground", mesh: { type: "box", width: 24, height: 1, depth: 24 }, ...collider },
			{ name: "wall", mesh: { type: "box", width: 24, height: 4, depth: 1 }, position: [0, 2.5, -6], ...collider },
			{ name: "crate", mesh: { type: "box", width: 2, height: 2, depth: 2 }, position: [5, 1.5, 3], ...collider },
		],
	});
}

const read = (page, source) => page.evaluate(`(() => { const viewer = window.sceneViewer; const view = viewer.getCollisionView(); return ${source}; })()`);
const wait = (page, milliseconds) => page.evaluate((time) => new Promise((resolve) => setTimeout(resolve, time)), milliseconds);

async function bake(page) {
	await execute(page, "bakeNavigation");
	await page.waitForFunction(() => !window.sceneViewer.getCollisionView().isBaking());
	await settle(page);
}

//==============================================================================
// 인스펙터의 고르는 칸에서 고르기.
//==============================================================================
async function choose(page, rowName, text) {
	await page.evaluate((name) => {
		const row = Array.from(document.querySelectorAll(`.inspectorPanel [data-row="${name}"]`)).find((element) => !element.hidden);
		row.scrollIntoView({ block: "center" });
		row.querySelector(".selectField").click();
	}, rowName);
	await page.evaluate((itemText) => {
		const item = Array.from(document.querySelectorAll("[role=option], [role=menuitem], [role=menuitemradio], .menuItem")).find((element) => element.textContent.trim() === itemText);
		item.click();
	}, text);
	await settle(page);
}

async function toggle(page, rowName) {
	await page.evaluate((name) => Array.from(document.querySelectorAll(`.inspectorPanel [data-row="${name}"]`)).find((element) => !element.hidden).querySelector(".toggleField").click(), rowName);
	await settle(page);
}

const readScreen = (page) => page.evaluate(async () => {
	await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
	return document.querySelector(".viewportCanvas").toDataURL("image/png");
});

try {
	//==============================================================================
	// 1. 충돌 칸.
	//==============================================================================
	const page = await openViewer("?lang=en");
	await waitForStatus(page, "Ready");
	await execute(page, "newFromTemplate", "empty");
	const [centerX, centerY] = await page.evaluate(() => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + rect.height / 2];
	});
	await drag(page, await readCard(page, "Cylinder"), [centerX, centerY + 40]);
	await waitForData(page, (data) => data.objects.length === 1);
	checkEqual(JSON.stringify((await readObject(page, "cylinder")).collider), "{}", "새로 놓은 도형에는 저절로 정하는 충돌이 있다");
	checkEqual(await read(page, "view.readShapeKind(\"cylinder\")"), "convexHull", "실린더는 볼록 다면체로 정해진다");
	await choose(page, "colliderType", "Capsule");
	checkEqual(JSON.stringify((await readObject(page, "cylinder")).collider), JSON.stringify({ type: "capsule" }), "종류 고르기");
	await toggle(page, "colliderFitted");
	const fitted = (await readObject(page, "cylinder")).collider;
	check(Math.abs(fitted.radius - 0.5) < 0.001 && Math.abs(fitted.height - 1) < 0.001 && fitted.axis === "y", "맞춤을 끄면 모형에서 잰 크기가 적힌다: " + JSON.stringify(fitted));
	await typeNumber(page, "Radius", "0.25");
	checkEqual((await readObject(page, "cylinder")).collider.radius, 0.25, "반지름 적기");
	await toggle(page, "isSensor");
	checkEqual((await readObject(page, "cylinder")).collider.isSensor, true, "트리거");
	await choose(page, "colliderType", "Box");
	checkEqual(JSON.stringify((await readObject(page, "cylinder")).collider), JSON.stringify({ type: "box", isSensor: true }), "종류를 바꾸면 크기는 비우고 재질과 트리거는 남긴다");
	await page.evaluate(() => {
		const viewerDocument = window.sceneViewer.getDocument();
		const data = viewerDocument.getData();
		viewerDocument.change("scale", { ...data, objects: data.objects.map((object) => ({ ...object, scale: [1, 0, 1] })) });
	});
	await settle(page);
	check(await page.evaluate(() => {
		const element = document.querySelector("[data-row=colliderError]");
		return !element.hidden && element.textContent.includes("cylinder");
	}), "지을 수 없는 충돌은 까닭이 뜬다");

	//==============================================================================
	// 2. 겹쳐 보기.
	//==============================================================================
	const mapPage = await openViewer("?lang=en");
	await waitForStatus(mapPage, "Ready");
	await dropFiles(mapPage, [["map.scene3d.json", { text: composeSceneText(false) }]]);
	await waitForData(mapPage, (data) => data.objects.length === 3);
	const plain = await readScreen(mapPage);
	await execute(mapPage, "toggleColliders");
	checkEqual(await readScreen(mapPage), plain, "충돌이 없으면 켜도 그려지는 것이 없다");
	check(await mapPage.evaluate(() => document.querySelector(".toastList").textContent.includes("No object has a collider")), "충돌이 없다고 알린다");
	await execute(mapPage, "addAllColliders");
	checkEqual((await readData(mapPage)).objects.filter((object) => JSON.stringify(object.collider) === "{}").length, 3, "모두에 충돌 넣기");
	checkEqual(await read(mapPage, "view.countShapes()"), 3, "충돌 모양의 수");
	await wait(mapPage, 100);
	check(await readScreen(mapPage) !== plain, "충돌 모양이 그려진다");
	await execute(mapPage, "toggleColliders");
	checkEqual(await readScreen(mapPage), plain, "끄면 화면이 바이트까지 그대로다");

	//==============================================================================
	// 3. 굽기.
	//==============================================================================
	checkEqual(await read(mapPage, "view.readBakeState()"), "none", "굽기 전");
	await bake(mapPage);
	const navigation = (await readData(mapPage)).navigation;
	check(navigation.file === "level.navigation" && /^[0-9a-f]{16}$/.test(navigation.sourceHash), "씬 파일에 구운 파일과 지문이 적힌다: " + JSON.stringify(navigation));
	checkEqual(await read(mapPage, "view.readBakeState()"), "fresh", "구운 뒤");
	check(await read(mapPage, "view.readMesh().getPolygonCount()") > 0, "걸을 수 있는 면이 있다");
	const crate = await readObject(mapPage, "crate");
	const moveCrate = (position) => mapPage.evaluate((value) => {
		const viewerDocument = window.sceneViewer.getDocument();
		const data = viewerDocument.getData();
		viewerDocument.change("tool.move", { ...data, objects: data.objects.map((object) => object.name === "crate" ? { ...object, position: value } : object) });
	}, position).then(() => settle(mapPage));
	await moveCrate([-4, 1.5, 2]);
	checkEqual(await read(mapPage, "view.readBakeState()"), "stale", "물체를 옮기면 낡는다");
	await execute(mapPage, "undo");
	checkEqual(await read(mapPage, "view.readBakeState()"), "fresh", "되돌리면 다시 최신이다");
	await execute(mapPage, "undo");
	checkEqual(JSON.stringify([(await readData(mapPage)).navigation, await read(mapPage, "view.readBakeState()"), await read(mapPage, "viewer.getDocument().getMadeFileList()")]), JSON.stringify([undefined, "none", []]), "굽기를 되돌리면 칸과 파일이 함께 없다");
	await execute(mapPage, "redo");
	checkEqual(await read(mapPage, "view.readBakeState()"), "fresh", "다시 하기");
	// 굽는 동안 고치면 고친 맵으로 다시 굽는다.
	await mapPage.evaluate(() => {
		window.sceneViewer.executeCommand("bakeNavigation");
		const viewerDocument = window.sceneViewer.getDocument();
		const data = viewerDocument.getData();
		viewerDocument.change("tool.move", { ...data, objects: data.objects.map((object) => object.name === "crate" ? { ...object, position: [-4, 1.5, 2] } : object) });
	});
	await mapPage.waitForFunction(() => !window.sceneViewer.getCollisionView().isBaking());
	await settle(mapPage);
	checkEqual(await read(mapPage, "view.readBakeState()"), "fresh", "굽는 동안 고쳐도 구운 것은 고친 맵의 것이다");
	check((await readData(mapPage)).navigation.sourceHash !== navigation.sourceHash, "지문이 바뀌었다");
	await moveCrate(crate.position);
	// 구역.
	await execute(mapPage, "selectAll");
	await mapPage.evaluate(() => window.sceneViewer.getDocument().setSelection([]));
	await settle(mapPage);
	await mapPage.evaluate(() => Array.from(document.querySelectorAll(".inspectorPanel button")).find((element) => element.textContent === "Add Area").click());
	await settle(mapPage);
	checkEqual(JSON.stringify((await readData(mapPage)).navigation.areas), JSON.stringify([{ index: 2, name: "Area 2", cost: 2 }]), "구역 더하기");
	await clickTreeRow(mapPage, "crate");
	await choose(mapPage, "navigationArea", "Area 2");
	checkEqual((await readObject(mapPage, "crate")).navigation.area, 2, "물체의 구역");
	await bake(mapPage);
	check(await read(mapPage, "view.readMesh().getSortedTiles().some((tile) => tile.data.polygonAreas.includes(2))"), "구운 메시에 그 구역이 있다");
	await execute(mapPage, "toggleNavigation");
	await execute(mapPage, "toggleNavigation");

	//==============================================================================
	// 4. 저장하고 다시 열기.
	//==============================================================================
	const saved = await downloadSceneText(mapPage);
	const files = await mapPage.evaluate(async () => Promise.all(window.downloadList.map(async ({ name, blob }) => [name, Array.from(new Uint8Array(await blob.arrayBuffer()))])));
	const bakedFile = files.find(([name]) => name === "level.navigation");
	check(bakedFile !== undefined && bakedFile[1].length > 100, "구운 파일이 씬과 함께 나간다");
	const reopenedPage = await openViewer("?lang=en");
	await waitForStatus(reopenedPage, "Ready");
	await dropFiles(reopenedPage, [[saved.name, { text: saved.text }], ["level.navigation", { bytes: bakedFile[1] }]]);
	await waitForData(reopenedPage, (data) => data.navigation !== undefined);
	checkEqual(await read(reopenedPage, "view.readBakeState()"), "fresh", "다시 열면 굽지 않고 최신이다");
	checkEqual((await downloadSceneText(reopenedPage)).text, saved.text, "다시 저장한 글이 같다");
	const lonePage = await openViewer("?lang=en", { isErrorExpected: true });
	await waitForStatus(lonePage, "Ready");
	await dropFiles(lonePage, [[saved.name, { text: saved.text }]]);
	await waitForData(lonePage, (data) => data.navigation !== undefined);
	checkEqual(await read(lonePage, "view.readBakeState()"), "missing", "구운 파일이 없으면 없다고 알고 씬은 열린다");
	checkEqual(JSON.stringify(await read(lonePage, "viewer.getDocument().getMissingFileList()")), JSON.stringify(["level.navigation"]), "빠진 파일 목록");
	await dropFiles(lonePage, [["level.navigation", { bytes: bakedFile[1] }]]);
	await lonePage.waitForFunction(() => window.sceneViewer.getCollisionView().readBakeState() === "fresh");

	//==============================================================================
	// 5. 걸어 보기.
	//==============================================================================
	await mapPage.bringToFront(); // 뒤로 간 탭은 화면을 그리지 않는다.
	await mapPage.evaluate(() => window.sceneViewer.getViewport().getCamera().setFreeView({ target: [0, 0.5, 4], distance: 8, azimuth: 0, elevation: 0.4, isOrthographic: false, orthographicHeight: 6, fieldOfView: 0.8 }));
	await settle(mapPage);
	const viewBefore = await read(mapPage, "JSON.stringify(viewer.getViewport().getCamera().readView())");
	const selectionBefore = await read(mapPage, "viewer.getDocument().getSelection().length");
	await mapPage.evaluate(() => window.sceneViewer.executeCommand("walk"));
	await wait(mapPage, 800);
	const stood = await read(mapPage, "viewer.getWalkMode().readState()");
	check(stood.isGrounded && Math.abs(stood.foot[1] - GROUND_TOP) < 0.03, "떨어져 땅에 선다: " + JSON.stringify(stood));
	await mapPage.keyboard.down("KeyW");
	await mapPage.keyboard.down("Shift");
	const track = await mapPage.evaluate(async () => {
		const list = [];
		for (const endTime = performance.now() + 2500; performance.now() < endTime;) {
			await new Promise((resolve) => requestAnimationFrame(resolve));
			list.push(window.sceneViewer.getWalkMode().readState());
		}
		return list;
	});
	await mapPage.keyboard.up("Shift");
	await mapPage.keyboard.up("KeyW");
	const nearest = Math.min(...track.map((state) => state.foot[2]));
	check(nearest < WALL_FACE + 0.6 && nearest > WALL_FACE + 0.39, `벽 앞까지 걷고 뚫지 않는다: ${nearest}`);
	check(track.every((state) => Math.abs(state.foot[1] - GROUND_TOP) < 0.03 && state.isGrounded), "걷는 동안 땅에 붙어 있다");
	await mapPage.keyboard.press("Space");
	const top = await mapPage.evaluate(async () => {
		let highest = 0;
		for (const endTime = performance.now() + 500; performance.now() < endTime;) {
			await new Promise((resolve) => requestAnimationFrame(resolve));
			highest = Math.max(highest, window.sceneViewer.getWalkMode().readState().foot[1]);
		}
		return highest;
	});
	check(top > GROUND_TOP + 0.5 && top < GROUND_TOP + 1.5, "뛰어오른다: " + top);
	await mapPage.keyboard.press("Delete");
	checkEqual((await readData(mapPage)).objects.length, 3, "걷는 동안의 글쇠는 고치는 데로 가지 않는다");
	await mapPage.keyboard.press("Escape");
	await settle(mapPage);
	check(await read(mapPage, "!viewer.getWalkMode().isWalking() && viewer.getViewport().isEditing()"), "Esc 로 나온다");
	checkEqual(await read(mapPage, "JSON.stringify(viewer.getViewport().getCamera().readView())"), viewBefore, "나오면 시점이 그대로다");
	checkEqual(await read(mapPage, "viewer.getDocument().getSelection().length"), selectionBefore, "고른 것도 그대로다");

	//==============================================================================
	// 6. 폴리지.
	//==============================================================================
	const forestPage = await openViewer("?lang=en");
	await waitForStatus(forestPage, "Ready");
	await execute(forestPage, "newFromTemplate", "terrain");
	await waitForData(forestPage, (data) => data.objects.some((object) => object.foliage !== undefined));
	const treeShapeCount = await read(forestPage, "view.countShapes()");
	check(treeShapeCount > 50, "심은 나무마다 충돌이 있다: " + treeShapeCount);
	const typesBefore = (await readObject(forestPage, "foliage")).foliage.types;
	await execute(forestPage, "addFoliageType", { name: "foliage", preset: "poppy" });
	const typesAfter = (await readObject(forestPage, "foliage")).foliage.types;
	checkEqual(JSON.stringify(typesAfter.slice(0, typesBefore.length)), JSON.stringify(typesBefore), "종류를 더해도 앞 종류의 충돌이 남는다");
	checkEqual(typesAfter.length, typesBefore.length + 1, "더한 종류");

	// 예제의 맵. (돌고 기울고 프리팹이 든 맵도 구운 파일이 최신으로 읽힌다)
	const ruinsPage = await openViewer("?lang=en");
	await waitForStatus(ruinsPage, "Ready");
	await dropFiles(ruinsPage, ["ruins.scene3d.json", "pine.scene3d.json", "hero.scene3d.json", "ground.terrain", "grass.foliage", "walk.navigation"].map((name) => [name, { path: "examples/scenewalk/" + name }]));
	await waitForData(ruinsPage, (data) => data.navigation !== undefined && data.navigation.file === "walk.navigation");
	await ruinsPage.waitForFunction(() => window.sceneViewer.getCollisionView().readBakeState() !== "missing");
	checkEqual(await read(ruinsPage, "view.readBakeState()"), "fresh", "예제 scenewalk 의 구운 파일");

	//==============================================================================
	// 7. 옛 씬 파일.
	//==============================================================================
	const oldPage = await openViewer("?lang=en");
	await waitForStatus(oldPage, "Ready");
	await dropFiles(oldPage, [["old.scene3d.json", { text: composeSceneText(false) }]]);
	await waitForData(oldPage, (data) => data.objects.length === 3);
	check(!/collider|navigation/.test((await downloadSceneText(oldPage)).text), "열고 저장해도 충돌과 길 찾기 칸이 생기지 않는다");
	checkEqual(readErrors(), "", "콘솔 오류가 없다");
}
finally {
	await close();
}
finish("씬 에디터의 충돌과 길 찾기");
