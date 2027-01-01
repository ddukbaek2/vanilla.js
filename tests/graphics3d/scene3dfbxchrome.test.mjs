//==============================================================================
// 3D 씬(Scene3D)의 FBX 모형 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/scene3dfbxchrome.test.mjs)
// - 1. 꼴 가르기: 확장자가 아니라 첫머리로 가른다. 글로 저장한 FBX 와 모르는 꼴은 까닭을 담아 던지고 문서와 화면이 그대로다.
// - 2. 축: 위와 앞의 짝 스물넷이 모두 +Y 위, +Z 앞으로 돈다. 단위는 미터가 된다.
// - 3. 화면: 센티미터, 미터, 단위를 적지 않은 것, Z 위로 저장한 같은 모형이 같은 화면이다. 클립을 돌린 자세도 같다. 재질 셋과 그림의 위아래가 맞다.
// - 4. 바깥 텍스처: 상대 경로, 모형 옆의 같은 이름 차례로 찾고 파일에 든 그림과 화면이 같다. 없거나 풀지 못하는 그림은 그것 없이 그리고 알린다.
// - 5. 이어받은 재질: Unlit 이 FBX 의 바탕색과 그림을 바르게(뒤집지 않고) 쓴다.
// - 6. 왕복과 지우기: 저장한 글을 다시 읽으면 화면이 바이트까지 같고, 지우면 텍스처가 남지 않는다.
// - 7. 저장소의 스킨 모형(mannequin.fbx)이 빈 자리에 1.8 로 선다.
// - 8. 블렌드 셰이프: 가중치 칸과 DeformPercent 의 클립이 같은 화면을 낸다. 다른 파일의 클립은 타깃의 이름으로 맞춘다.
// - 러스트 판(vanilla-engine) src/graphics3d/scene3dfbx.rs 의 시험이 같은 기준이다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";
import { createPatternPng, createPatternTga, createTestFbx } from "./fbxfixture.mjs";
import { createRigTable } from "./fbxrigfixture.mjs";
import { Matrix4 } from "../../src/base/matrix4.js";
import { createQuaternionFromFbxEuler } from "../../src/graphics3d/skinnedmodel.js";
import { readSceneFbx, readSceneModelFormat } from "../../src/graphics3d/scene3dfbx.js";
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { encodeTextFbx } from "./fbxtextfixture.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const toArrayBuffer = (buffer) => new Uint8Array(buffer).buffer;

//==============================================================================
// 1. 꼴 가르기. (GL 없이)
//==============================================================================
const oldTextFbx = Buffer.from("; FBX 6.1.0 project file\n; ----\nFBXHeaderExtension:  {\n\tFBXVersion: 6100\n}\n");
const readError = (bytes) => {
	try {
		return readSceneModelFormat(bytes);
	}
	catch (error) {
		return error.message;
	}
};
checkEqual(readSceneModelFormat(fs.readFileSync(path.join(repositoryPath, "examples/ancientmountain/assets/fox.glb"))), "glb", "GLB");
checkEqual(readSceneModelFormat(createTestFbx()), "fbx", "FBX");
checkEqual(readSceneModelFormat(Buffer.from("; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 7400\n}\n")), "fbx", "글로 저장한 FBX");
const oldBinaryFbx = createTestFbx();
oldBinaryFbx.writeUInt32LE(6100, 23);
check(readError(oldBinaryFbx).includes("7.0 보다 옛"), "이진으로 저장한 옛 FBX: " + readError(oldBinaryFbx));
check(readError(oldTextFbx).includes("7.0 보다 옛"), "글로 저장한 옛 FBX: " + readError(oldTextFbx));
check(readError(Buffer.from("{}")).includes("아니다"), "모르는 꼴: " + readError(Buffer.from("{}")));
check(readError(Buffer.alloc(0)).includes("아니다"), "빈 파일: " + readError(Buffer.alloc(0)));

//==============================================================================
// 2. 축과 단위. (GL 없이)
//==============================================================================
const axisList = [0, 1, 2].flatMap((axis) => [1, -1].map((sign) => [0, 1, 2].map((index) => index === axis ? sign : 0)));
let pairCount = 0;
for (const up of axisList) {
	for (const front of axisList.filter((axis) => axis.every((value, index) => value * up[index] === 0))) {
		const { sceneData } = await readSceneFbx(toArrayBuffer(createTestFbx({ up: up, front: front, unitScaleFactor: 2.54 })), "model.fbx");
		const rootNode = sceneData.nodeList[sceneData.rootNodeIndices[0]];
		const elements = Matrix4.createRotationFromQuaternion(createQuaternionFromFbxEuler(...rootNode.rotationEulerDegrees)).getElements();
		[[up, [0, 1, 0]], [front, [0, 0, 1]]].forEach(([axis, expected]) => {
			expected.forEach((value, row) => checkNear(elements[row] * axis[0] + elements[row + 4] * axis[1] + elements[row + 8] * axis[2], value, 1e-6, `위 ${up} 앞 ${front}`));
		});
		checkNear(rootNode.scale[0], 0.0254, 1e-9, "인치");
		pairCount += 1;
	}
}
checkEqual(pairCount, 24, "위와 앞의 짝");
const plainContent = await readSceneFbx(toArrayBuffer(createTestFbx()), "models/box.fbx");
checkEqual(plainContent.sceneData.animationList.map((animation) => animation.name).join(), "Swing", "채널이 없는 스택은 뺀다");
checkEqual(plainContent.missingTextureList.map((texture) => `${texture.name}: ${texture.pathList.join(", ")}`).join(), "pattern.png: models/textures/pattern.png, models/pattern.png", "찾을 자리");
const absoluteContent = await readSceneFbx(toArrayBuffer(createTestFbx({ imageRelativeName: "D:\\art\\pattern.png" })), "box.fbx");
checkEqual(absoluteContent.missingTextureList[0].pathList.join(), "pattern.png", "다른 기계의 경로는 이름만 쓴다");
const emptyContent = await readSceneFbx(toArrayBuffer(createTestFbx({ hasMesh: false })), "box.fbx");
check(emptyContent.warningList.length === 1 && emptyContent.warningList[0].code === "noMesh" && emptyContent.warningList[0].text.includes("그릴 메시가 없다"), "메시가 없는 FBX: " + JSON.stringify(emptyContent.warningList));

//==============================================================================
// 저장소와 지은 파일을 내주는 http 서버.
//==============================================================================
const patternPng = createPatternPng();
const patternTga = createPatternTga();
const virtualFileTable = {
	"centimeter.fbx": createTestFbx({ imageBytes: patternPng }),
	"meter.fbx": createTestFbx({ imageBytes: patternPng, unitScaleFactor: 100 }),
	"nounit.fbx": createTestFbx({ imageBytes: patternPng, unitScaleFactor: null }),
	"zup.fbx": createTestFbx({ imageBytes: patternPng, up: [0, 0, 1], front: [0, -1, 0] }),
	"renamed.glb": createTestFbx({ imageBytes: patternPng }),
	"relative/box.fbx": createTestFbx(),
	"relative/textures/pattern.png": patternPng,
	"beside/box.fbx": createTestFbx(),
	"beside/pattern.png": patternPng,
	"missing/box.fbx": createTestFbx(),
	"unknown/box.fbx": createTestFbx({ imageBytes: Buffer.from("unknown image"), imageFileName: "pattern.dds", imageRelativeName: "pattern.dds" }),
	"targa/box.fbx": createTestFbx({ imageBytes: patternTga }),
	"targaside/box.fbx": createTestFbx({ imageFileName: "pattern.tga", imageRelativeName: "pattern.tga" }),
	"targaside/pattern.tga": patternTga,
	"empty.fbx": createTestFbx({ hasMesh: false }),
	"ascii.fbx": oldTextFbx,
	"text/box.fbx": encodeTextFbx(await new FbxLoader().parseNodeRecords(toArrayBuffer(createTestFbx({ imageBytes: patternPng })))),
	...createRigTable(),
	"mannequin.fbx": fs.readFileSync(path.join(repositoryPath, "examples/ancientmountain/assets/mannequin.fbx")),
};
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>scene3dfbx</title><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	const bytes = virtualFileTable[requestPath.replace("/files/", "")] ?? (filePath.startsWith(repositoryPath) && fs.existsSync(filePath) && !fs.statSync(filePath).isDirectory() ? fs.readFileSync(filePath) : null);
	response.writeHead(bytes !== null ? 200 : 404, { "Content-Type": requestPath.endsWith(".js") ? "text/javascript" : "application/octet-stream" });
	response.end(bytes);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].find((chromePath) => chromePath && fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });

try {
	const page = await browser.newPage();
	const pageErrorList = [];
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	const result = await page.evaluate(async () => {
		const { Scene3D } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, stencil: true, preserveDrawingBuffer: true });
		const textureSet = new Set();
		const createTexture = gl.createTexture.bind(gl);
		const deleteTexture = gl.deleteTexture.bind(gl);
		gl.createTexture = () => {
			const texture = createTexture();
			textureSet.add(texture);
			return texture;
		};
		gl.deleteTexture = (texture) => {
			textureSet.delete(texture);
			deleteTexture(texture);
		};
		const readFile = async (filePath) => {
			const response = await fetch("/files/" + filePath);
			if (!response.ok) {
				throw new Error("missing file " + filePath);
			}
			return new Uint8Array(await response.arrayBuffer());
		};
		const createScene = async (data) => {
			const scene = await Scene3D.createFromFiles(gl, typeof data === "string" ? data : JSON.stringify(data), readFile);
			scene.getRenderer().setAsyncProgramBuild(false);
			return scene;
		};
		const drawScene = (scene) => {
			scene.draw();
			const pixels = new Uint8Array(canvas.width * canvas.height * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const measureDifference = (pixels, others) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				count += [0, 1, 2].some((channel) => Math.abs(pixels[index + channel] - others[index + channel]) > 8) ? 1 : 0;
			}
			return count;
		};
		const createData = (model, object = {}, materials = []) => ({
			kind: "scene3d", version: 1,
			cameras: [{ name: "main", eyePosition: [0.8, 0.9, 3], targetPosition: [0.1, 0.6, 0], nearDistance: 0.1, farDistance: 20 }],
			materials: materials,
			objects: [{ name: "model", model: model, ...object }],
		});
		const result = { differenceTable: {}, warningTable: {} };

		// 3. 화면.
		const scene = await createScene(createData("centimeter.fbx"));
		const pixels = drawScene(scene);
		result.drawnCount = measureDifference(pixels, new Uint8Array(pixels.length));
		result.clipNameList = scene.findObject("model").getAnimationNameList();
		result.warningTable.embedded = scene.findObject("model").getModelWarningList();
		const swing = { animation: { clip: "Swing", time: 0.999, isPlaying: false } };
		const swingScene = await createScene(createData("centimeter.fbx", swing));
		const swingPixels = drawScene(swingScene);
		result.differenceTable.swing = measureDifference(pixels, swingPixels);
		swingScene.destroy();
		for (const model of ["meter.fbx", "nounit.fbx", "zup.fbx", "renamed.glb", "relative/box.fbx", "beside/box.fbx", "text/box.fbx", "targa/box.fbx", "targaside/box.fbx"]) {
			const otherScene = await createScene(createData(model));
			result.differenceTable[model] = measureDifference(pixels, drawScene(otherScene));
			result.warningTable[model] = otherScene.findObject("model").getModelWarningList();
			otherScene.destroy();
			const otherSwingScene = await createScene(createData(model, swing));
			result.differenceTable[model + " Swing"] = measureDifference(swingPixels, drawScene(otherSwingScene));
			otherSwingScene.destroy();
		}

		// 씬의 재질에 바로 적은 TGA.
		const texturePixelsList = [];
		for (const file of ["beside/pattern.png", "targaside/pattern.tga"]) {
			const textureScene = await createScene({ ...createData(undefined, {}, [{ name: "picture", type: "unlit", baseColorTexture: file }]), objects: [{ name: "box", mesh: { type: "box" }, material: "picture" }] });
			texturePixelsList.push(drawScene(textureScene));
			textureScene.destroy();
		}
		result.textureDifference = measureDifference(...texturePixelsList);
		result.texturedCount = texturePixelsList[1].filter((value, index) => index % 4 === 0 && value > 200).length;

		// 4. 없는 그림, 풀지 못하는 그림, 메시가 없는 것.
		for (const model of ["missing/box.fbx", "unknown/box.fbx", "empty.fbx"]) {
			const otherScene = await createScene(createData(model));
			result.differenceTable[model] = measureDifference(pixels, drawScene(otherScene));
			result.warningTable[model] = otherScene.findObject("model").getModelWarningList();
			otherScene.destroy();
		}

		// 1. 읽지 못하면 거절하고 그대로.
		const text = scene.toJsonText();
		result.asciiError = await scene.findObject("model").setModel("ascii.fbx").then(() => "", (error) => error.message);
		result.isKeptText = scene.toJsonText() === text;
		result.keptDifference = measureDifference(pixels, drawScene(scene));

		// 5. 이어받은 재질. (정면에서 앞면의 위와 아래, 팔)
		const followedData = createData("centimeter.fbx", { material: "flat" }, [{ name: "flat", type: "unlit", isMaterialFollowed: true }]);
		followedData.cameras = [{ name: "main", isOrthographic: true, orthographicHeight: 1.2, eyePosition: [0, 0.5, 3], targetPosition: [0, 0.5, 0], nearDistance: 0.1, farDistance: 20 }];
		const followedScene = await createScene(followedData);
		const followedPixels = drawScene(followedScene);
		const readPixel = (x, y) => {
			const offset = (Math.round((y - 0.5) / 1.2 * 240 + 120) * 320 + Math.round(x / 1.2 * 240 + 160)) * 4;
			return Array.from(followedPixels.subarray(offset, offset + 3));
		};
		result.followedColorList = [readPixel(0, 0.8), readPixel(0, 0.2), readPixel(0.5, 0.8)];
		followedScene.destroy();

		// 6. 왕복과 지우기.
		const againScene = await createScene(text);
		result.differenceTable.again = drawScene(againScene).some((value, index) => value !== pixels[index]) ? 1 : 0;
		againScene.destroy();
		scene.destroy();
		result.leftTextureCount = textureSet.size;

		// 7. 저장소의 스킨 모형.
		const slotData = createData(undefined, { isSlot: true, fit: { size: 1.8, axis: "height" } });
		slotData.cameras = [{ name: "main", isOrthographic: true, orthographicHeight: 2.4, eyePosition: [0, 1, 5], targetPosition: [0, 1, 0], nearDistance: 0.1, farDistance: 20 }];
		const slotScene = await createScene(slotData);
		await slotScene.findSlot().setModel("dropped.fbx", await readFile("mannequin.fbx"));
		const slotPixels = drawScene(slotScene);
		const rowList = [];
		for (let y = 0; y < 240; ++y) {
			if (slotPixels.subarray(y * 1280, (y + 1) * 1280).some((value, index) => index % 4 !== 3 && value > 0)) {
				rowList.push(y);
			}
		}
		result.mannequinRange = [rowList[0], rowList[rowList.length - 1]].map((y) => (y - 120) / 240 * 2.4 + 1);
		result.warningTable.mannequin = slotScene.findSlot().getModelWarningList();
		slotScene.destroy();

		// 8. 블렌드 셰이프.
		const drawMorph = async (object) => {
			const data = createData("morph.fbx", object);
			data.cameras = [{ name: "main", isOrthographic: true, orthographicHeight: 3, eyePosition: [1, 1.5, 5], targetPosition: [1, 1.5, 0], nearDistance: 0.1, farDistance: 20 }];
			const morphScene = await createScene(data);
			return { morphScene, morphPixels: drawScene(morphScene) };
		};
		const flat = await drawMorph({ morphWeights: { Smile: 0, Blink: 0, Frown: 0 } });
		const smile = await drawMorph({ morphWeights: { Smile: 0.5, Blink: 1, Frown: 0 } });
		const talk = await drawMorph({ animation: { clip: "Talk", time: 0.5, isPlaying: false } });
		result.morphDifferenceList = [measureDifference(flat.morphPixels, smile.morphPixels), measureDifference(smile.morphPixels, talk.morphPixels)];
		const model = talk.morphScene.findObject("model").getModel();
		await model.addAnimationsFromFbxBytes((await readFile("morphreversed.fbx")).buffer, "Other");
		model.playAnimation("Other", 0);
		model.setAnimationTime(0.75);
		model.update(0);
		result.morphWeightList = ["Smile", "Blink", "Frown"].map((name) => model.getMorphWeight(name));
		[flat, smile, talk].forEach(({ morphScene }) => morphScene.destroy());
		result.error = gl.getError();
		return result;
	});
	check(result.drawnCount > 5000, "그려진 화소: " + result.drawnCount);
	checkEqual(result.clipNameList.join(), "Swing", "클립 이름");
	check(result.differenceTable.swing > 500, "클립으로 팔이 움직인다: " + result.differenceTable.swing);
	for (const model of ["meter.fbx", "nounit.fbx", "zup.fbx", "renamed.glb", "relative/box.fbx", "beside/box.fbx", "text/box.fbx", "targa/box.fbx", "targaside/box.fbx"]) {
		// 배정밀도로 옮긴 자리의 끝자리가 달라 모서리의 화소 몇 개는 다를 수 있다.
		check(result.differenceTable[model] <= 8, `${model} 의 화면: ${result.differenceTable[model]}`);
		check(result.differenceTable[model + " Swing"] <= 8, `${model} 의 Swing: ${result.differenceTable[model + " Swing"]}`);
		checkEqual(result.warningTable[model].length, 0, `${model} 의 알림`);
	}
	checkEqual(result.warningTable.embedded.length, 0, "그림이 든 파일의 알림");
	check(result.differenceTable["missing/box.fbx"] > 500, "그림 없이 그린다");
	checkEqual(JSON.stringify(result.warningTable["missing/box.fbx"]), JSON.stringify([{ code: "textureMissing", nameList: ["pattern.png"], pathList: ["missing/textures/pattern.png", "missing/pattern.png"], text: '텍스처 "pattern.png" 이(가) 없다. (찾은 자리: missing/textures/pattern.png, missing/pattern.png)' }]), "없는 그림의 알림");
	check(result.textureDifference === 0 && result.texturedCount > 1000, `씬의 재질에 적은 TGA: ${result.textureDifference}, ${result.texturedCount}`);
	checkEqual(result.warningTable["unknown/box.fbx"].map((warning) => `${warning.code} ${warning.nameList}`).join(), "textureUnreadable pattern.dds", "풀지 못하는 그림의 알림");
	checkEqual(result.warningTable["empty.fbx"].map((warning) => warning.code).join(), "noMesh", "메시가 없는 것의 알림");
	check(result.asciiError.includes("ascii.fbx") && result.asciiError.includes("7.0 보다 옛"), "글로 저장한 옛 FBX 의 오류: " + result.asciiError);
	check(result.isKeptText && result.keptDifference === 0, "읽지 못하면 문서와 화면이 그대로다");
	// 재질의 색은 선형이라 화면에서는 밝아진다. (0.9, 0.8, 0.1 → 243, 231, 89, 모형이 제 재질로 그릴 때와 같은 뜻)
	[[230, 20, 20], [20, 20, 230], [243, 231, 89]].forEach((color, index) => color.forEach((value, channel) => checkNear(result.followedColorList[index][channel], value, 3, `이어받은 색 ${index}: ${result.followedColorList[index]}`)));
	checkEqual(result.differenceTable.again, 0, "저장한 글을 다시 읽은 화면");
	checkEqual(result.leftTextureCount, 0, "지운 뒤 남은 텍스처");
	checkNear(result.mannequinRange[0], 0, 0.03, "마네킹의 바닥");
	checkNear(result.mannequinRange[1], 1.8, 0.03, "마네킹의 키");
	checkEqual(result.warningTable.mannequin.length, 0, "마네킹의 알림");
	check(result.morphDifferenceList[0] > 500, "가중치로 모습이 바뀐다: " + result.morphDifferenceList[0]);
	checkEqual(result.morphDifferenceList[1], 0, "가중치 칸과 클립의 화면");
	checkNear(result.morphWeightList, [0, 0.5, 0], 1e-6, "차례와 이름이 다른 파일의 가중치");
	checkEqual(result.error, 0, "GL 오류");
	checkEqual(pageErrorList.join("\n"), "", "페이지 오류");
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

finish("3D 씬의 FBX");
