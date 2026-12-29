//==============================================================================
// 씬 에디터의 지형과 VRM 의 툰 재질. (크롬)
// - 만들기 창, 마우스로 올리고 내리고 칠하기, 되돌리기와 다시 하기, 레이어 더하기와 빼기, 지형 위에 도형 놓기,
//   저장한 파일로 다시 열기, 폴더에 저장하기, 지형이 있는 시작 틀, VRM 을 놓을 때의 칸까지 본다.
//==============================================================================
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { dropFiles, execute, readData, settle, startViewer, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

const VRM_PATH = "examples/toonshading/assets/VRM1_Constraint_Twist_Sample.vrm";
const FOX_FILE_PATH = "examples/ancientmountain/assets/fox.glb";

//==============================================================================
// 씬 화면의 비율 자리를 창의 점으로.
//==============================================================================
function readPoint(page, ratioX, ratioY) {
	return page.evaluate((x, y) => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [rect.left + rect.width * x, rect.top + rect.height * y];
	}, ratioX, ratioY);
}

async function stroke(page, pointList, holdMilliseconds = 0) {
	await page.mouse.move(...await readPoint(page, ...pointList[0]));
	await page.mouse.down();
	for (const point of pointList.slice(1)) {
		await page.mouse.move(...await readPoint(page, ...point), { steps: 8 });
	}
	await new Promise((resolve) => setTimeout(resolve, holdMilliseconds));
	await page.mouse.up();
	await settle(page);
}

//==============================================================================
// 지형의 지금 값. (가장 높고 낮은 높이, 가운데 높이, 가운데에서 가장 짙은 레이어, 레이어 수, 값 전체의 지문)
//==============================================================================
function readTerrain(page, name) {
	return page.evaluate((terrainName) => {
		const data = window.sceneViewer.getDocument().readTerrainData(terrainName);
		if (data === null) {
			return null;
		}
		const readMark = (bytes) => bytes.reduce((mark, value) => (Math.imul(mark, 31) + value) >>> 0, 7);
		const heights = data.getHeights();
		const [x, z] = [data.getWidth() / 2, data.getDepth() / 2];
		return {
			highest: heights.reduce((result, value) => Math.max(result, value), -Infinity), lowest: heights.reduce((result, value) => Math.min(result, value), Infinity),
			center: data.readHeight(x, z), centerLayer: data.readDominantLayer(x, z), layerCount: data.getLayerCount(), resolution: data.getResolution(), width: data.getWidth(), depth: data.getDepth(),
			heightMark: readMark(new Uint8Array(heights.buffer, heights.byteOffset, heights.byteLength)), weightMark: readMark(data.getWeights()),
		};
	}, name);
}

const readBrush = (page) => page.evaluate(() => window.sceneViewer.getViewport().getTool("terrain").getSettings());
const readToolName = (page) => page.evaluate(() => window.sceneViewer.getViewport().getToolName());
const readUndoLabel = (page) => page.evaluate(() => window.sceneViewer.getDocument().getUndoLabel());
const isDirty = (page) => page.evaluate(() => window.sceneViewer.getDocument().isDirty());
const findTerrain = (data, name = "terrain") => data.objects.find((object) => object.name === name);

//==============================================================================
// 만들기 창의 칸에 적기.
//==============================================================================
async function writeDialogNumber(page, rowName, text) {
	const point = await page.evaluate((name) => {
		const rect = document.querySelector(`dialog [data-row=${name}] .numberField`).getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + rect.height / 2];
	}, rowName);
	await page.mouse.click(...point);
	await page.evaluate(() => document.activeElement.select());
	await page.keyboard.type(text);
	await page.evaluate(() => document.activeElement.blur());
}

const viewer = await startViewer();
try {
	const page = await viewer.openViewer("?lang=en");
	await waitForStatus(page, "Ready");
	await execute(page, "newFromTemplate", "studio");

	// 만들기. (메뉴의 이름, 창, 크기와 해상도)
	check(await page.evaluate(() => window.sceneViewer.readMenus().find((menu) => menu.name === "add").itemList.some((item) => item !== null && item.text.startsWith("Create Terrain"))), "추가 메뉴에 지형이 있다");
	await page.evaluate(() => {
		window.sceneViewer.executeCommand("createTerrain");
	});
	await page.waitForSelector("dialog[open] .terrainBody");
	await writeDialogNumber(page, "terrainWidth", "64");
	await writeDialogNumber(page, "terrainDepth", "48");
	await page.click("dialog [data-row=terrainResolution] .selectField");
	await page.evaluate(() => Array.from(document.querySelectorAll(".menuItem, [role=menuitem], [role=menuitemradio]")).find((element) => element.textContent.includes("129")).click());
	await page.click("dialog .button.primary");
	await waitForData(page, (data) => data.objects.some((object) => object.terrain !== undefined));
	await page.waitForFunction(() => window.sceneViewer.getViewport().getToolName() === "terrain");
	await settle(page);
	let data = await readData(page);
	let terrain = await readTerrain(page, "terrain");
	checkEqual([terrain.width, terrain.depth, terrain.resolution, terrain.layerCount].join(), "64,48,129,3", "창에 적은 크기와 해상도");
	checkEqual(findTerrain(data).position.join(), "-32,0,-24", "지형의 가운데가 원점이다");
	checkEqual(findTerrain(data).terrain.layers.map((layer) => layer.name).join(), "grass,dirt,rock", "처음 레이어");
	checkEqual(data.objects.find((object) => object.name === "floor").isVisible, false, "겹치는 바닥은 숨긴다");
	check(data.fog.endDistance >= 64, "가까운 포그를 민다");
	checkEqual(await readToolName(page), "terrain", "만들면 붓을 쥔다");
	check(await page.evaluate(() => document.querySelector("[data-row=rotationAngle]") === null && document.querySelector("[data-row=scale]") === null), "지형에는 회전과 스케일 칸이 없다");

	// 마우스로 올리기, 되돌리기, 다시 하기.
	const flat = terrain;
	await stroke(page, [[0.5, 0.5], [0.52, 0.5], [0.5, 0.5]], 500);
	const raised = await readTerrain(page, "terrain");
	check(raised.center > 0.4, `누르고 있으면 올라간다 (${raised.center.toFixed(2)})`);
	checkEqual(raised.lowest, 0, "붓 밖은 그대로다");
	checkEqual(await readUndoLabel(page), "terrainSculpt", "되돌리기의 이름");
	await execute(page, "undo");
	checkEqual((await readTerrain(page, "terrain")).heightMark, flat.heightMark, "붓질 하나를 한 번에 되돌린다");
	checkEqual(await readUndoLabel(page), "add", "그 앞은 만들기다");
	await execute(page, "redo");
	checkEqual((await readTerrain(page, "terrain")).heightMark, raised.heightMark, "다시 하면 같은 땅이다");

	// 만들기까지 되돌렸다가 다시 하면 깎은 땅 그대로다.
	await execute(page, "undo");
	await execute(page, "undo");
	checkEqual((await readData(page)).objects.some((object) => object.terrain !== undefined), false, "만들기를 되돌린다");
	checkEqual(await readToolName(page) !== "terrain", true, "지형이 없으면 붓을 놓는다");
	await execute(page, "redo");
	await execute(page, "redo");
	checkEqual((await readTerrain(page, "terrain")).heightMark, raised.heightMark, "만들기부터 다시 해도 같은 땅이다");
	await execute(page, "tool.terrain");

	// Shift 로 내리기, 단축키, 높이 집기.
	await page.keyboard.down("Shift");
	await stroke(page, [[0.3, 0.6], [0.31, 0.6]], 400);
	await page.keyboard.up("Shift");
	check((await readTerrain(page, "terrain")).lowest < -0.2, "Shift 를 누르면 내려간다");
	const radius = (await readBrush(page)).radius;
	await page.keyboard.press("]");
	check((await readBrush(page)).radius > radius, "] 로 붓이 커진다");
	await page.keyboard.press("[");
	await page.keyboard.press("3");
	checkEqual((await readBrush(page)).brush, "level", "숫자로 붓의 갈래");
	await page.keyboard.down("Shift");
	await stroke(page, [[0.5, 0.5]]);
	await page.keyboard.up("Shift");
	// 언덕의 높이와 가파르기는 누른 시간만큼이라 기계마다 다르다. 그 점이 닿는 땅의 높이와 견준다.
	const pickedPosition = await page.evaluate((x, y) => window.sceneViewer.getViewport().readDropPosition(x, y, { bounds: null }), ...await readPoint(page, 0.5, 0.5));
	check(pickedPosition[1] > 0.2, "언덕을 집었다");
	checkNear((await readBrush(page)).levelHeight, pickedPosition[1], 0.02, "Shift 와 클릭으로 높이를 집는다");
	checkEqual(await readUndoLabel(page), "terrainSculpt", "높이 집기는 되돌리기에 남지 않는다");
	const leveledBefore = await readTerrain(page, "terrain");
	await stroke(page, [[0.62, 0.55], [0.63, 0.55]], 700);
	check((await readTerrain(page, "terrain")).heightMark !== leveledBefore.heightMark, "평평하게로 고른다");
	await page.keyboard.press("2");
	const smoothedBefore = await readTerrain(page, "terrain");
	await stroke(page, [[0.5, 0.5], [0.52, 0.5]], 300);
	check((await readTerrain(page, "terrain")).highest <= smoothedBefore.highest, "부드럽게는 더 솟지 않는다");
	await page.keyboard.press("4");
	const noiseBefore = await readTerrain(page, "terrain");
	await stroke(page, [[0.4, 0.45], [0.42, 0.45]], 200);
	check((await readTerrain(page, "terrain")).heightMark !== noiseBefore.heightMark, "노이즈를 얹는다");

	// 칠하기.
	const unpainted = await readTerrain(page, "terrain");
	await page.click("[data-layer='1']");
	await settle(page);
	checkEqual([(await readBrush(page)).brush, (await readBrush(page)).layerIndex].join(), "paint,1", "레이어를 누르면 그 레이어로 칠한다");
	await stroke(page, [[0.4, 0.5], [0.6, 0.5], [0.4, 0.5]], 500);
	const painted = await readTerrain(page, "terrain");
	checkEqual(painted.centerLayer, 1, "마우스로 길을 칠한다");
	checkEqual(painted.heightMark, unpainted.heightMark, "칠해도 높이는 그대로다");
	await execute(page, "undo");
	checkEqual((await readTerrain(page, "terrain")).weightMark, unpainted.weightMark, "칠한 것을 되돌린다");
	await execute(page, "redo");
	checkEqual((await readTerrain(page, "terrain")).weightMark, painted.weightMark, "칠한 것을 다시 한다");

	// 레이어 더하기와 빼기.
	await execute(page, "addTerrainLayer", { name: "terrain", preset: "sand" });
	checkEqual([(await readTerrain(page, "terrain")).layerCount, findTerrain(await readData(page)).terrain.layers.length, (await readBrush(page)).layerIndex].join(), "4,4,3", "레이어를 더하고 고른다");
	await execute(page, "undo");
	checkEqual([(await readTerrain(page, "terrain")).layerCount, findTerrain(await readData(page)).terrain.layers.length].join(), "3,3", "더한 것을 되돌린다");
	checkEqual((await readTerrain(page, "terrain")).weightMark, painted.weightMark, "무게도 그대로다");
	await execute(page, "redo");
	await execute(page, "removeTerrainLayer", { name: "terrain", index: 1 });
	checkEqual(findTerrain(await readData(page)).terrain.layers.map((layer) => layer.name).join(), "grass,rock,sand", "가운데 레이어를 뺀다");
	checkEqual((await readTerrain(page, "terrain")).layerCount, 3, "자료의 레이어도 빠진다");
	await execute(page, "undo");
	checkEqual((await readTerrain(page, "terrain")).centerLayer, 1, "뺀 레이어의 칠이 돌아온다");

	// 그림을 레이어에 놓기.
	const pictureBytes = await page.evaluate(async () => {
		const canvas = document.createElement("canvas");
		canvas.width = 8;
		canvas.height = 8;
		canvas.getContext("2d").fillRect(0, 0, 8, 8);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		return Array.from(new Uint8Array(await blob.arrayBuffer()));
	});
	const dropOn = (selector, fileName) => page.evaluate((target, name, bytes) => {
		const rect = document.querySelector(target).getBoundingClientRect();
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(new File([new Uint8Array(bytes)], name));
		window.dispatchEvent(new DragEvent("drop", { dataTransfer: dataTransfer, clientX: rect.left + rect.width / 2, clientY: rect.top + 10, bubbles: true, cancelable: true }));
	}, selector, fileName, pictureBytes);
	await dropOn("[data-layer='2']", "cliff.png");
	await waitForData(page, (value) => value.objects.some((object) => object.terrain !== undefined && object.terrain.layers[2].baseColorTexture === "cliff.png"));
	await dropOn(".layerCard.isAdding", "moss.png");
	await waitForData(page, (value) => value.objects.some((object) => object.terrain !== undefined && object.terrain.layers.length === 5 && object.terrain.layers[4].name === "moss"));
	checkEqual((await readTerrain(page, "terrain")).layerCount, 5, "목록에 놓은 그림이 새 레이어가 된다");

	// 재질.
	await page.click("[data-row=isTriplanar] .toggleField");
	await settle(page);
	checkEqual(findTerrain(await readData(page)).terrain.isTriplanar, true, "세 방향 투영을 켠다");

	// 지형 위에 도형 놓기.
	const cardPoint = await page.evaluate(() => {
		const rect = document.querySelector("[data-id='mesh:sphere']").getBoundingClientRect();
		return [rect.left + 20, rect.top + 20];
	});
	await page.mouse.move(...cardPoint);
	await page.mouse.down();
	await page.mouse.move(...await readPoint(page, 0.5, 0.5), { steps: 8 });
	await page.mouse.up();
	await settle(page);
	data = await readData(page);
	const sphere = data.objects.find((object) => object.name === "sphere");
	const [ground, slope] = await page.evaluate((x, z) => {
		const terrainData = window.sceneViewer.getDocument().readTerrainData("terrain");
		const readSlope = (moveX, moveZ) => Math.abs(terrainData.readHeight(x + moveX, z + moveZ) - terrainData.readHeight(x - moveX, z - moveZ));
		return [terrainData.readHeight(x, z), readSlope(0.5, 0) + readSlope(0, 0.5)];
	}, sphere.position[0] + 32, sphere.position[2] + 24);
	check(ground > 0.2, "언덕 위에 놓았다");
	checkNear(sphere.position[1], ground + 0.5 * (1 + slope), 0.2, "도형이 땅에 붙는다"); // 도형의 상자가 비탈에 닿아 놓이므로 가파른 만큼 더 뜬다.
	checkEqual(await readToolName(page) !== "terrain", true, "다른 것을 고르면 앞의 도구로 돌아간다");

	// 저장한 파일로 다시 열기.
	const saved = await page.evaluate(async () => {
		window.downloadList.length = 0;
		window.sceneViewer.executeCommand("downloadScene");
		return Promise.all(window.downloadList.map(async ({ name, blob }) => [name, Array.from(new Uint8Array(await blob.arrayBuffer())), blob.type]));
	});
	const savedNameList = saved.map(([name]) => name);
	check(savedNameList.includes("terrain.terrain") && savedNameList.includes("terrain-grass.webp") && savedNameList[savedNameList.length - 1].endsWith(".scene3d.json"), "지형과 레이어 그림이 씬과 함께 나간다: " + savedNameList.join());
	checkEqual(saved.find(([name]) => name === "terrain.terrain")[2], "application/octet-stream", "지형 파일의 갈래");
	checkEqual(await isDirty(page), false, "저장하면 고친 것이 없다");
	const savedTerrain = await readTerrain(page, "terrain");
	await execute(page, "undo");
	await execute(page, "redo");
	checkEqual(await isDirty(page), false, "저장한 자리로 돌아오면 고친 것이 없다");
	const secondPage = await viewer.openViewer("?lang=en");
	await waitForStatus(secondPage, "Ready");
	await dropFiles(secondPage, [...saved.map(([name, bytes]) => [name, { bytes: bytes }]), ["cliff.png", { bytes: pictureBytes }], ["moss.png", { bytes: pictureBytes }]]);
	await waitForData(secondPage, (value) => value.objects.some((object) => object.terrain !== undefined && object.terrain.layers.length === 5));
	const reopened = await readTerrain(secondPage, "terrain");
	checkEqual([reopened.heightMark, reopened.weightMark].join(), [savedTerrain.heightMark, savedTerrain.weightMark].join(), "다시 열면 같은 땅이다");
	checkEqual(JSON.stringify(findTerrain(await readData(secondPage))), JSON.stringify(findTerrain(await readData(page))), "다시 열면 같은 칸이다");
	checkEqual(await secondPage.evaluate(() => window.sceneViewer.getDocument().getMissingFileList().length), 0, "없는 파일이 없다");
	await secondPage.close();

	// 지형이 있는 시작 틀, 폴더에 저장하기.
	await execute(page, "newFromTemplate", "terrain");
	await waitForData(page, (value) => value.objects.some((object) => object.terrain !== undefined && object.terrain.layers.length === 3));
	const template = await readTerrain(page, "terrain");
	check(template.highest > 10 && template.lowest < 2, "언덕이 있는 땅이다");
	checkEqual(await isDirty(page), false, "시작 틀은 고친 것이 아니다");
	await page.evaluate(() => {
		window.folderWriteList = [];
		window.pickCount = 0;
		const createHandle = (name) => ({
			name: name, getDirectoryHandle: async (childName) => createHandle(childName), isSameEntry: async () => false,
			getFileHandle: async (fileName, options) => {
				if (options === undefined || options.create !== true) {
					throw new DOMException("no file", "NotFoundError"); // 빈 폴더.
				}
				return { name: fileName, createWritable: async () => ({ write: async (contents) => window.folderWriteList.push([fileName, contents.length]), close: async () => {} }) };
			},
		});
		window.showSaveFilePicker = async () => {
			throw new Error("not expected");
		};
		window.showDirectoryPicker = async () => {
			window.pickCount += 1;
			return createHandle("valley");
		};
		window.sceneViewer.executeCommand("save");
	});
	await page.waitForFunction(() => window.folderWriteList.some(([name]) => name.endsWith(".scene3d.json")));
	await settle(page);
	const firstNameList = await page.evaluate(() => window.folderWriteList.map(([name]) => name));
	check(firstNameList.includes("terrain.terrain") && firstNameList.includes("terrain-rock.webp") && firstNameList.includes("valley.scene3d.json"), "저장하면 폴더에 지형과 그림까지 쓴다: " + firstNameList.join());
	await page.waitForFunction(() => !window.sceneViewer.getDocument().isDirty());
	await execute(page, "tool.terrain");
	await stroke(page, [[0.5, 0.7], [0.55, 0.7]], 200);
	checkEqual(await isDirty(page), true, "깎으면 고친 것이 있다");
	await page.evaluate(() => {
		window.folderWriteList.length = 0;
		window.sceneViewer.executeCommand("save");
	});
	await page.waitForFunction(() => !window.sceneViewer.getDocument().isDirty());
	const secondNameList = await page.evaluate(() => window.folderWriteList.map(([name]) => name));
	check(secondNameList.includes("terrain.terrain") && !secondNameList.includes("terrain-rock.webp"), "두 번째부터는 바뀐 파일만 쓴다: " + secondNameList.join());
	checkEqual(await page.evaluate(() => window.pickCount), 1, "폴더는 한 번만 고른다");
	await execute(page, "undo");
	checkEqual(await isDirty(page), true, "저장한 뒤 되돌리면 고친 것이 있다");
	await execute(page, "redo");
	checkEqual(await isDirty(page), false, "다시 하면 저장한 것과 같다");

	// 깨진 지형 파일은 알리고 아무것도 더하지 않는다.
	await dropFiles(page, [["broken.terrain", { bytes: [1, 2, 3, 4] }]]);
	await page.waitForFunction(() => Array.from(document.querySelectorAll(".toast.isError")).some((element) => element.textContent.includes("broken.terrain")));
	checkEqual((await readData(page)).objects.filter((object) => object.terrain !== undefined).length, 1, "깨진 지형은 더하지 않는다");

	// 새로 놓는 VRM 은 저의 툰 재질로 켜진 채, 다른 모델에는 칸이 없다.
	await page.evaluate(() => {
		delete window.showDirectoryPicker;
		delete window.showSaveFilePicker;
	});
	await execute(page, "newFromTemplate", "studio");
	await dropFiles(page, [["person.vrm", { path: VRM_PATH }]]);
	await waitForData(page, (value) => value.objects.some((object) => object.model === "person.vrm"));
	const person = (await readData(page)).objects.find((object) => object.model === "person.vrm");
	checkEqual(person.isMtoonFollowed, true, "새로 놓는 VRM 은 툰 재질을 켠다");
	await page.click("[data-row=isMtoonFollowed] .toggleField");
	await settle(page);
	checkEqual((await readData(page)).objects.find((object) => object.name === person.name).isMtoonFollowed, undefined, "인스펙터에서 끈다");
	await execute(page, "undo");
	await execute(page, "shading.unlit");
	await execute(page, "shading.shaded");
	await dropFiles(page, [["fox.glb", { path: FOX_FILE_PATH }]], [0.7, 0.6]);
	await waitForData(page, (value) => value.objects.some((object) => object.model === "fox.glb"));
	checkEqual((await readData(page)).objects.find((object) => object.model === "fox.glb").isMtoonFollowed, undefined, "VRM 이 아니면 칸을 적지 않는다");
	checkEqual(await page.evaluate(() => document.querySelector("[data-row=isMtoonFollowed]")), null, "VRM 이 아니면 인스펙터에도 없다");
	checkEqual(viewer.readErrors(), "", "페이지 오류");
}
finally {
	await viewer.close();
}
finish("씬 에디터의 지형과 툰 재질");
