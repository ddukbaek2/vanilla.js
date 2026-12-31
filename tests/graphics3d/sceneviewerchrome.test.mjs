//==============================================================================
// 씬 에디터 도구(tools/sceneviewer)의 여는 길과 보기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/sceneviewerchrome.test.mjs)
// - 묶은 sceneviewer.html 을 띄운다. (소스를 고쳤으면 node tools/sceneviewer/build.mjs 로 먼저 묶는다)
// - 1. 고정 화면(capture=1): 기본 씬 셋에 모델을 넣어 window.__sceneReady 가 서고, 두 번 연 화면이 바이트까지 같다. 읽지 못하면 __sceneError 가 서고 __sceneReady 는 거짓이다.
// - 2. 끌어다 놓기: 모델, 씬과 딸린 모델과 텍스처, .hdr 환경 그림. (주소의 씬을 연 보기에서는 빈 자리에 끼운다)
// - 3. 손으로 돌리고 옮기고 다가간 카메라와 고친 값이 내려받은 씬 파일에 담기고, 그 파일을 다시 열면 같은 화면이다.
// - 4. FBX: 모델과 바깥 텍스처를 함께 놓고, 조명과 카메라를 고쳐 내려받아 다시 열면 같은 화면이다. 텍스처가 없으면 무엇이 없는지 상태줄에 알리고, 뒤늦게 놓으면 다시 읽는다. 주소로 연 FBX 는 그 주소 옆에서 텍스처를 찾는다.
// - 5. 한국어와 영어.
//   고치는 일(놓기, 손잡이, 하이어라키, 되돌리기)은 sceneeditorchrome.test.mjs.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { createPatternPng, createTestFbx } from "./fbxfixture.mjs";
import { clickTreeRow, downloadSceneText, dropFiles, execute, FOX_ADDRESS, FOX_PATH, readCanvas, readData, readTreeRow, startViewer, typeNumber, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

const fbxBytes = createTestFbx();
const patternBytes = createPatternPng();
const { openViewer, readErrors, close } = await startViewer({ "/virtual/box.fbx": fbxBytes, "/virtual/textures/pattern.png": patternBytes });

try {
	//==============================================================================
	// 1. 고정 화면.
	//==============================================================================
	for (const sceneName of ["studio", "toon", "realistic"]) {
		const imageList = [];
		for (let index = 0; index < 2; ++index) {
			const page = await openViewer(`?scene=${sceneName}&model=${FOX_ADDRESS}&clip=Walk&time=0.4&capture=1`);
			await page.waitForFunction("window.__sceneReady === true", { timeout: 60000 });
			imageList.push(await page.evaluate(() => document.querySelector("canvas").toDataURL("image/png")));
			const elementCount = await page.evaluate(() => document.querySelectorAll("input, select").length);
			checkEqual(elementCount, 0, "고정 화면에는 조작 칸이 없다");
			await page.close();
		}
		check(imageList[0].length > 20000, `${sceneName} 의 고정 화면이 비었다`);
		check(imageList[0] === imageList[1], `${sceneName} 의 두 번 연 화면이 바이트까지 같다`);
	}
	const scenePage = await openViewer(`?scene=scenes/toon.scene3d.json&model=${FOX_ADDRESS}&capture=1`);
	await scenePage.waitForFunction("window.__sceneReady === true", { timeout: 60000 });
	await scenePage.close();
	const errorPage = await openViewer("?scene=nothing.scene3d.json&capture=1", { isErrorExpected: true });
	await errorPage.waitForFunction("window.__sceneError !== undefined", { timeout: 60000 });
	const errorState = await errorPage.evaluate(() => [window.__sceneError, window.__sceneReady]);
	check(errorState[0].includes("nothing.scene3d.json") && errorState[1] === false, "없는 씬: " + errorState.join(", "));
	await errorPage.close();

	//==============================================================================
	// 2. 끌어다 놓기.
	//==============================================================================
	const page = await openViewer("?scene=studio&lang=en");
	await waitForStatus(page, "Ready");
	check(await page.evaluate(() => !window.sceneViewer.isEditing() && document.querySelector(".hierarchyPanel").offsetParent === null), "주소의 씬은 고치는 칸을 접은 보기로 연다");
	await execute(page, "mode.edit");
	check((await readTreeRow(page, "model")).text.includes("model slot"), "처음에는 모델 슬롯");
	await execute(page, "mode.view");
	await dropFiles(page, [["my fox.glb", { path: FOX_PATH }]]);
	await waitForData(page, (data) => data.objects.some((object) => object.name === "model" && object.model === "my fox.glb" && object.animation !== undefined));
	await waitForStatus(page, "Ready");
	check(await page.evaluate(() => document.querySelector(".creditText").textContent.includes("PixelMannen")), "모델 파일의 저작자가 보인다");
	check(await page.evaluate(() => document.querySelector(".animationBar .selectText").textContent === "Survey"), "끼운 모델의 첫 클립이 돈다");
	const droppedScene = {
		kind: "scene3d", version: 1, name: "dropped", cameras: [{ name: "main", eyePosition: [2, 2, 4], targetPosition: [0, 0.5, 0] }], keep: { me: true },
		materials: [{ name: "pattern", type: "unlit", baseColorTexture: "textures/pattern.png" }],
		objects: [{ name: "panel", mesh: { type: "box" }, material: "pattern" }, { name: "character", isSlot: true, fit: { size: 1 }, model: "models/animal.glb" }],
	};
	await dropFiles(page, [["dropped.scene3d.json", { text: JSON.stringify(droppedScene) }], ["pattern.png", { path: "examples/assets/spritesheet.png" }], ["animal.glb", { path: FOX_PATH }]]);
	await waitForData(page, (data) => data.name === "dropped");
	await waitForStatus(page, "Ready");
	checkEqual((await readData(page)).objects[1].model, "models/animal.glb", "씬이 쓰는 모델은 따로 끼우지 않는다");
	checkEqual(await page.evaluate(() => window.sceneViewer.getDocument().getMissingFileList().length), 0, "딸린 파일을 이름으로 찾는다");
	const hdrFile = ["light.hdr", { bytes: [...Array.from(new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n")), ...Array.from({ length: 8 }, () => [128, 100, 80, 129]).flat()] }];
	await dropFiles(page, [hdrFile]);
	await waitForData(page, (data) => data.environment !== undefined && data.environment.file === "light.hdr" && data.environment.isSkyVisible === true);

	// 루프를 끄면 문서에 적히고, 끝에서 멈추면 재생 단추로 돌아와 처음부터 다시 돈다.
	const loopPage = await openViewer(`?scene=studio&model=${FOX_ADDRESS}&lang=en`);
	await waitForStatus(loopPage, "Ready");
	const readClip = () => loopPage.evaluate(() => {
		const object = window.sceneViewer.getDocument().getScene().findObject("model");
		return { time: object.getAnimationTime(), duration: object.getModel().getAnimationList().find((clip) => clip.name === "Survey").duration };
	});
	const readPlayTitle = () => loopPage.evaluate(() => document.querySelector(".animationBar .playButton").title);
	await loopPage.evaluate(() => document.querySelector(".animationBar .playButton + button").click());
	await waitForData(loopPage, (data) => data.objects.find((object) => object.name === "model").animation.isLoop === false);
	checkEqual(await readPlayTitle(), "Pause", "도는 동안은 일시 정지 단추");
	await loopPage.evaluate(() => window.sceneViewer.getDocument().getScene().update(100));
	await loopPage.waitForFunction(() => document.querySelector(".animationBar .playButton").title === "Play", { timeout: 60000 });
	const endedClip = await readClip();
	checkEqual(endedClip.time, endedClip.duration, "루프를 끈 클립은 끝에서 멈춘다");
	checkEqual(JSON.stringify(JSON.parse((await downloadSceneText(loopPage)).text).objects.find((object) => object.name === "model").animation), `{"clip":"Survey","isLoop":false}`, "끝난 채로 저장해도 게임에서는 처음부터 돈다");
	await loopPage.evaluate(() => document.querySelector(".animationBar .playButton").click());
	await loopPage.waitForFunction(() => document.querySelector(".animationBar .playButton").title === "Pause", { timeout: 60000 });
	check((await readClip()).time < endedClip.duration, "재생 단추로 처음부터 다시 돈다");
	await loopPage.evaluate(() => document.querySelector(".animationBar .playButton + button").click());
	await waitForData(loopPage, (data) => data.objects.find((object) => object.name === "model").animation.isLoop === undefined);
	await loopPage.close();

	//==============================================================================
	// 3. 고쳐서 내려받기.
	//==============================================================================
	const canvasBox = await page.evaluate(() => {
		const rect = document.querySelector(".viewportCanvas").getBoundingClientRect();
		return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
	});
	const readCamera = async () => JSON.parse((await downloadSceneText(page)).text).cameras[0];
	const startCamera = await readCamera();
	await page.mouse.move(canvasBox.x, canvasBox.y);
	await page.mouse.down();
	await page.mouse.move(canvasBox.x + 60, canvasBox.y + 20, { steps: 6 });
	await page.mouse.up();
	const rotatedCamera = await readCamera();
	await page.mouse.wheel({ deltaY: -200 });
	await waitForData(page, (data, eyeZ) => data.cameras[0].eyePosition[2] !== eyeZ, rotatedCamera.eyePosition[2]);
	const zoomedCamera = await readCamera();
	await page.mouse.down({ button: "right" });
	await page.mouse.move(canvasBox.x + 100, canvasBox.y + 40, { steps: 4 });
	await page.mouse.up({ button: "right" });
	const pannedCamera = await readCamera();
	const readDistance = (camera) => Math.hypot(...camera.eyePosition.map((value, axis) => value - camera.targetPosition[axis]));
	const readAzimuth = (camera) => Math.atan2(camera.eyePosition[0] - camera.targetPosition[0], camera.eyePosition[2] - camera.targetPosition[2]);
	check(Math.abs(readAzimuth(rotatedCamera) - readAzimuth(startCamera) + 60 * 0.008) < 0.001, `끈 만큼 돈다: ${readAzimuth(startCamera)} → ${readAzimuth(rotatedCamera)}`);
	check(Math.abs(readDistance(rotatedCamera) - readDistance(startCamera)) < 0.0002, "돌려도 거리는 그대로");
	check(Math.abs(readDistance(zoomedCamera) / readDistance(rotatedCamera) - Math.exp(-200 * 0.0012)) < 0.001, "휠로 다가간다");
	check(Math.hypot(...pannedCamera.targetPosition.map((value, axis) => value - zoomedCamera.targetPosition[axis])) > 0.05 && Math.abs(readDistance(pannedCamera) - readDistance(zoomedCamera)) < 0.0002, "오른쪽 끌기로 옮긴다");
	await execute(page, "mode.edit");
	await clickTreeRow(page, "main");
	await typeNumber(page, "Field of View", "40");
	await execute(page, "mode.view");
	const saved = await downloadSceneText(page);
	const savedData = JSON.parse(saved.text);
	checkEqual(saved.name, "dropped.scene3d.json", "내려받는 이름");
	checkEqual(savedData.cameras[0].fieldOfView, 0.69813, "칸에 적은 시야각");
	checkEqual(savedData.environment.file, "light.hdr", "끌어다 놓은 환경 그림");
	checkEqual(JSON.stringify(savedData.keep), `{"me":true}`, "모르는 칸");
	// 크롬은 그림을 한가할 때 뽑아서 화면 그리기가 바쁘면 몇 초 뒤에 준다. (GPU 가 없는 기계) 새로 내려받은 것이 생길 때까지 기다린다.
	const downloadCount = await page.evaluate(() => window.downloadList.length);
	await page.evaluate(() => window.sceneViewer.executeCommand("downloadImage"));
	await page.waitForFunction((count) => window.downloadList.length > count, { timeout: 60000 }, downloadCount);
	const imageBytes = await page.evaluate(() => {
		const download = window.downloadList[window.downloadList.length - 1];
		return { name: download.name, size: download.blob.size, type: download.blob.type };
	});
	check(imageBytes.name === "dropped.png" && imageBytes.type === "image/png" && imageBytes.size > 3000, "그림으로 내려받기: " + JSON.stringify(imageBytes));
	const editedImage = await readCanvas(page);
	// 내려받은 씬을 같은 파일들과 다시 연다.
	const waitForSceneName = (target, name) => target.waitForFunction((expectedName) => window.sceneViewer.readSceneName() === expectedName, { timeout: 60000 }, name);
	await dropFiles(page, [["again.scene3d.json", { text: saved.text }], ["pattern.png", { path: "examples/assets/spritesheet.png" }], ["animal.glb", { path: FOX_PATH }], hdrFile]);
	await waitForSceneName(page, "again");
	await waitForStatus(page, "Ready");
	check((await downloadSceneText(page)).text === saved.text, "다시 연 씬의 글이 바이트까지 같다");
	check(await readCanvas(page) === editedImage, "다시 연 화면이 바이트까지 같다");
	await execute(page, "fitModel");
	const fittedCamera = (await readData(page)).cameras[0];
	check(fittedCamera.fit !== undefined && fittedCamera.fit.margin === 1.15 && fittedCamera.fit.object === "character", "모델에 맞추기는 저절로 맞추는 카메라로 적는다: " + JSON.stringify(fittedCamera));
	await execute(page, "resetScene");
	await waitForData(page, (data) => data.cameras[0].fit === undefined); // 씬을 다시 여는 일이라 명령보다 늦게 끝난다.
	check((await downloadSceneText(page)).text === saved.text, "처음 값으로 되돌린다");

	//==============================================================================
	// 4. FBX.
	//==============================================================================
	const fbxFile = ["box.fbx", { bytes: Array.from(fbxBytes) }];
	const patternFile = ["pattern.png", { bytes: Array.from(patternBytes) }];
	const fbxPage = await openViewer("?scene=studio&lang=en");
	await waitForStatus(fbxPage, "Ready");
	await dropFiles(fbxPage, [fbxFile]);
	await waitForStatus(fbxPage, "Ready with warnings");
	const readScreenText = () => fbxPage.evaluate(() => document.body.innerText);
	check((await readScreenText()).includes(`Texture "pattern.png" was not found. Looked in: textures/pattern.png, pattern.png.`), "없는 텍스처를 영어 화면에는 영어로 알린다: " + (await readScreenText()).slice(-400));
	checkEqual((await readScreenText()).match(/[가-힣]+/g)?.filter((text) => text !== "한국어").join() ?? "", "", "영어 화면에 한국어가 없다");
	// 옛 FBX 와 모델이 아닌 파일.
	await dropFiles(fbxPage, [["words.fbx", { text: "; FBX 6.1.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 6100\n}\n" }], ["notes.glb", { text: "hello" }]]);
	await fbxPage.waitForFunction(() => document.body.innerText.includes("notes.glb is not a GLB or FBX file") && document.body.innerText.includes("words.fbx is an FBX older than 7.0"), { timeout: 60000 });
	check(!JSON.stringify(await readData(fbxPage)).includes("words.fbx"), "읽지 못하는 모델은 씬에 들이지 않는다");
	await execute(fbxPage, "togglePlaying");
	const untexturedImage = await readCanvas(fbxPage);
	await dropFiles(fbxPage, [patternFile]);
	await fbxPage.waitForFunction(() => document.querySelector(".statusText").textContent === "Ready", { timeout: 60000 });
	check(await readCanvas(fbxPage) !== untexturedImage, "뒤늦게 놓은 텍스처가 그려진다");
	await fbxPage.close();
	const bothPage = await openViewer("?scene=studio&lang=en");
	await waitForStatus(bothPage, "Ready");
	await dropFiles(bothPage, [fbxFile, patternFile]);
	await waitForData(bothPage, (data) => data.objects.some((object) => object.model === "box.fbx" && object.animation !== undefined));
	await waitForStatus(bothPage, "Ready");
	checkEqual(await bothPage.evaluate(() => document.querySelector(".statusText").textContent), "Ready", "함께 놓은 텍스처를 찾는다");
	const fbxStartData = JSON.parse((await downloadSceneText(bothPage)).text);
	await execute(bothPage, "togglePlaying");
	await execute(bothPage, "mode.edit");
	await typeNumber(bothPage, "Elevation", "20");
	await clickTreeRow(bothPage, "main");
	await typeNumber(bothPage, "Field of View", "40");
	await execute(bothPage, "mode.view");
	const fbxSaved = await downloadSceneText(bothPage);
	const fbxEditedData = JSON.parse(fbxSaved.text);
	check(fbxEditedData.cameras[0].fieldOfView !== fbxStartData.cameras[0].fieldOfView && JSON.stringify(fbxEditedData.light) !== JSON.stringify(fbxStartData.light), "고친 카메라와 조명이 담긴다");
	checkEqual(fbxEditedData.objects.find((object) => object.isSlot).model, "box.fbx", "내려받은 씬의 모델");
	const fbxImage = await readCanvas(bothPage);
	await bothPage.close();
	const againPage = await openViewer("?scene=toon&lang=en");
	await waitForStatus(againPage, "Ready");
	await dropFiles(againPage, [["again.scene3d.json", { text: fbxSaved.text }], fbxFile, patternFile]);
	await waitForSceneName(againPage, "again");
	await waitForStatus(againPage, "Ready");
	check((await downloadSceneText(againPage)).text === fbxSaved.text, "다시 연 FBX 씬의 글이 바이트까지 같다");
	check(await readCanvas(againPage) === fbxImage, "다시 연 FBX 씬의 화면이 바이트까지 같다");
	await againPage.close();
	const addressPage = await openViewer("?scene=studio&model=/virtual/box.fbx&clip=Swing&time=0.5&lang=en");
	await waitForStatus(addressPage, "Ready");
	checkEqual(await addressPage.evaluate(() => document.querySelector(".statusText").textContent), "Ready", "주소로 연 FBX 의 텍스처를 그 옆에서 찾는다");
	await addressPage.close();

	//==============================================================================
	// 5. 언어.
	//==============================================================================
	await page.evaluate(() => window.sceneViewer.executeCommand("language.ko"));
	await waitForStatus(page, "준비됨");
	await page.click(".menuButton");
	await page.waitForFunction(() => document.querySelector(".menu") !== null && document.querySelector(".menu").innerText.includes("씬 파일 내려받기"), { timeout: 60000 });
	check((await page.evaluate(() => document.documentElement.lang)) === "ko", "한국어로 바꾼다");
	await page.close();
	checkEqual(readErrors(), "", "페이지 오류");
}
finally {
	await close();
}

finish("씬 에디터의 여는 길과 보기");
