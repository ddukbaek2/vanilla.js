//==============================================================================
// 점광이 여덟보다 많은 장면의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/manypointlightschrome.test.mjs)
// - 240 x 180 의 RGBA16F 판에 HDR 출력으로 구 48 개와 바닥 조각 48 개, 점광과 스포트라이트 60 개를 그린다. 물체마다 닿는 빛은 여덟 이하다.
// - 1. 정답: 물체마다 그 물체에 닿는 빛만 담은 빛 묶음(여덟 이하, 모든 프로그램이 예전 길)으로 그린 그림. 툰과 Lit 을 하나씩, 그리기 줄(자동 묶음), drawMeshInstanced 로 그려 견준다.
// - 2. 정답: 빛을 하나씩만 켜고 그려 더한 그림. (Lit)
// - 3. 자동 묶음의 드로우콜 수는 점광이 하나일 때와 같다.
// - 4. 여덟보다 많은 빛이 닿으면 센 여덟이 걸리고, setPointLightLimit 을 낮추면 물체마다 그 수만 걸린다.
// - 5. 점광 그림자: 여덟째 뒤에 있는 castsShadow 빛의 그림자가 그 빛만 담은 여덟 이하의 장면과 같다.
// - 6. 재질 조각이 점광 유니폼을 직접 읽는 툰 재질은 고른 빛을 옛 유니폼 여덟 칸으로 받는다.
// - 7. 빛이 멀어지며 빠지는 동안 한 걸음의 화면 차이가 작다. (툭 튀지 않는다)
// - 8. 블록 하나(256)를 넘는 번호의 빛도 같은 값으로 그린다.
// - 9. 스킨 모형(공통 길, 받은 셰이더의 길)이 여덟째 뒤의 빛과 그 그림자를 받는다.
// - 10. 영구 인스턴스 버퍼는 버퍼 전체를 물체 하나로 보고 고른다.
// - 11. 프로그램을 맡겨 짓는 동안에도 고른 빛으로 그린다.
// - 12. 카메라 상대 그리기에서도 같은 빛을 고른다.
// - 13. 점광 40 개를 적은 3D 씬 파일이 마지막 빛과 그 그림자까지 그린다.
// - 14. 미리 짓기(prewarmDrawQueue)가 번호 목록을 도는 프로그램을 짓는다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>manypointlights</title><body><canvas id=\"canvas\" width=\"240\" height=\"180\"></canvas></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonMaterial, ToonRenderer, LitMaterial, MeshBuilder, LightEnvironment, createBoxGeometry, createSphereGeometry, DrawQueue3D, ShadowAtlas, SkinnedModel, SkinnedModelRenderer, Scene3D, Matrix4, Vector3 } = await import("/import.js");
		const WIDTH = 240;
		const HEIGHT = 180;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false });
		gl.getExtension("EXT_color_buffer_float");
		const colorTexture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, colorTexture);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, WIDTH, HEIGHT);
		const depthRenderbuffer = gl.createRenderbuffer();
		gl.bindRenderbuffer(gl.RENDERBUFFER, depthRenderbuffer);
		gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, WIDTH, HEIGHT);
		const framebuffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTexture, 0);
		gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRenderbuffer);
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false); // 정답과 견주는 첫 화면이 짓는 중의 것이 되지 않게 한다. (11 에서만 켠다)
		renderer.setHdrOutput(true);
		const buildMesh = (geometry) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
			return renderer.createMesh(builder.readArrays());
		};
		const sphereMesh = buildMesh(createSphereGeometry(0.4, 24, 16));
		const tileMesh = buildMesh(createBoxGeometry(1, 0.1, 1));
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 6, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.9, WIDTH / HEIGHT, 0.1, 40);
		// 물체. (구 8 x 6, 바닥 조각 8 x 6)
		const objectList = [];
		for (let index = 0; index < 48; ++index) {
			const position = [(index % 8) - 3.5, 0.4, Math.floor(index / 8) - 2.5];
			objectList.push({ mesh: sphereMesh, position: position, radius: sphereMesh.boundingRadius, matrix: Matrix4.createTranslation(...position) });
		}
		for (let index = 0; index < 48; ++index) {
			const position = [(index % 8) - 3.5, -0.05, Math.floor(index / 8) - 2.5];
			objectList.push({ mesh: tileMesh, position: position, radius: tileMesh.boundingRadius, matrix: Matrix4.createTranslation(...position) });
		}
		// 빛. (10 x 6 격자, 넷에 하나는 스포트라이트)
		const createLights = () => {
			const lightList = [];
			for (let index = 0; index < 60; ++index) {
				const light = { position: [(index % 10) * 0.9 - 4.05, 1, Math.floor(index / 10) - 2.6], color: [0.3 + (index * 7 % 5) * 0.2, 0.3 + (index * 3 % 7) * 0.12, 0.3 + (index * 5 % 4) * 0.25], intensity: 0.5 + (index % 3) * 0.3, range: 1, decay: index % 2 === 0 ? 2 : 0, rangeExponent: index % 5 === 0 ? 2 : 4 };
				if (index % 4 === 1) {
					light.direction = [0.2, -1, 0.1];
					light.innerConeAngle = 0.4;
					light.outerConeAngle = 1;
				}
				lightList.push(light);
			}
			return lightList;
		};
		const lightList = createLights();
		// 경계 구에 닿는 빛. (범위 구만 본다, 원뿔 밖의 스포트라이트도 담는다)
		const readTouching = (object, lights) => {
			return lights.filter((light) => Math.hypot(...light.position.map((value, axis) => value - object.position[axis])) < light.range + object.radius);
		};
		const setDark = (target) => {
			target.setLight([-0.3, -1, -0.4], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		};
		const createLightSet = (lights) => {
			const lightSet = renderer.createLightSet();
			setDark(lightSet);
			lightSet.setPointLights(lights);
			return lightSet;
		};
		setDark(renderer);
		const readTarget = () => {
			const pixels = new Float32Array(WIDTH * HEIGHT * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.FLOAT, pixels);
			return pixels;
		};
		const bindTarget = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, WIDTH, HEIGHT);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		};
		const readStatistics = () => {
			const statistics = renderer.getFrameStatistics();
			return { drawCallCount: statistics.drawCallCount, culledPointLightCount: statistics.culledPointLightCount };
		};
		// 한 장면 그리기. (lightSetList 를 주면 물체마다의 빛 묶음)
		const drawScene = (pathName, material, lightSetList = null, objects = objectList) => {
			bindTarget();
			const readOptions = (index) => lightSetList !== null ? { material: material, lightSet: lightSetList[index] } : { material: material };
			if (pathName === "queue") {
				const queue = new DrawQueue3D();
				objects.forEach((object, index) => queue.addMesh(object.mesh, object.matrix, readOptions(index)));
				queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			}
			else {
				renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
				if (pathName === "instanced") {
					for (const mesh of [sphereMesh, tileMesh]) {
						const instances = objects.filter((object) => object.mesh === mesh).map((object) => ({ modelMatrix: object.matrix }));
						if (instances.length > 0) {
							renderer.drawMeshInstanced(mesh, instances, readOptions(0));
						}
					}
				}
				else {
					objects.forEach((object, index) => renderer.drawMesh(object.mesh, object.matrix, readOptions(index)));
				}
				renderer.endFrame();
			}
			return { pixels: readTarget(), ...readStatistics() };
		};
		const compare = (first, second) => {
			let differentCount = 0;
			let maximumDifference = 0;
			let maximumValue = 0;
			for (let index = 0; index < first.length; ++index) {
				if (index % 4 === 3) {
					continue;
				}
				const difference = Math.abs(first[index] - second[index]);
				differentCount += difference !== 0 ? 1 : 0;
				maximumDifference = Math.max(maximumDifference, difference);
				maximumValue = Math.max(maximumValue, second[index]);
			}
			return { differentCount, maximumDifference, maximumValue };
		};
		const output = { pathList: [], glErrorList: [] };
		const toonMaterial = new ToonMaterial({ name: "manyLightToon" });
		const litMaterial = new LitMaterial({ baseColorFactor: [0.8, 0.7, 0.6], metallicFactor: 0.2, roughnessFactor: 0.6 });
		const lightSetList = objectList.map((object) => createLightSet(readTouching(object, lightList)));
		output.maximumTouchingCount = Math.max(...objectList.map((object) => readTouching(object, lightList).length));

		// 1, 3. 물체마다의 정답과 견주기.
		for (const [materialName, material] of [["toon", toonMaterial], ["lit", litMaterial], ["none", null]]) {
			renderer.setPointLights(lightList);
			const reference = drawScene("mesh", material, lightSetList);
			for (const pathName of ["mesh", "queue", "instanced"]) {
				renderer.setPointLights(lightList);
				const listed = drawScene(pathName, material);
				renderer.setPointLights([lightList[0]]);
				const single = drawScene(pathName, material);
				output.pathList.push({ name: `${materialName}/${pathName}`, ...compare(listed.pixels, reference.pixels), drawCallCount: listed.drawCallCount, singleDrawCallCount: single.drawCallCount, culledPointLightCount: listed.culledPointLightCount });
			}
			output.glErrorList.push(gl.getError());
		}

		// 2. 빛마다 따로 그려 더하기.
		const sumPixels = new Float32Array(WIDTH * HEIGHT * 4);
		for (const light of lightList) {
			renderer.setPointLights([light]);
			const { pixels } = drawScene("queue", litMaterial);
			for (let index = 0; index < pixels.length; ++index) {
				sumPixels[index] += pixels[index];
			}
		}
		renderer.setPointLights(lightList);
		output.sum = compare(drawScene("queue", litMaterial).pixels, sumPixels);

		// 4. 한 물체에 여덟보다 많은 빛.
		const crowdList = [];
		for (let index = 0; index < 20; ++index) {
			const angle = index / 20 * Math.PI * 2;
			crowdList.push({ position: [Math.cos(angle) * 0.9 - 0.5, 0.8, Math.sin(angle) * 0.9 - 0.5], color: [1, 0.9, 0.8], intensity: 0.1 + (index * 7 % 20) * 0.1, range: 3 });
		}
		const crowdObjects = [{ ...objectList[19] }];
		const strongest = (count) => crowdList.filter((light) => crowdList.filter((other) => other.intensity > light.intensity).length < count);
		output.crowdList = [];
		for (const limit of [8, 3]) {
			renderer.setPointLights(crowdList);
			renderer.getLightSet().getLightEnvironment().setPointLightLimit(limit);
			const listed = drawScene("mesh", litMaterial, null, crowdObjects);
			renderer.setPointLights(strongest(limit));
			output.crowdList.push({ limit: limit, strongestCount: strongest(limit).length, ...compare(listed.pixels, drawScene("mesh", litMaterial, null, crowdObjects).pixels) });
		}
		renderer.setPointLights(crowdList);
		renderer.getLightSet().getLightEnvironment().setPointLightLimit(0);
		output.zeroLimit = compare(drawScene("mesh", litMaterial, null, crowdObjects).pixels, new Float32Array(WIDTH * HEIGHT * 4)).maximumDifference;
		renderer.getLightSet().getLightEnvironment().setPointLightLimit(8);

		// 5. 점광 그림자.
		const shadowAtlas = new ShadowAtlas(gl, 1024, 256);
		const shadowLight = { position: [0.2, 2.5, 0.3], color: [1, 1, 1], intensity: 4, range: 6, castsShadow: true };
		const farLights = Array.from({ length: 30 }, (unused, index) => ({ position: [50 + index, 0, 0], color: [1, 1, 1], intensity: 1, range: 1 }));
		const drawShadowed = (lights, material, isCasting) => {
			renderer.setPointLights(lights);
			shadowAtlas.updateLights(renderer.getLightSet().getLightEnvironment().getPointLights());
			const queue = new DrawQueue3D();
			objectList.forEach((object) => queue.addMesh(object.mesh, object.matrix, { material: material, castsShadow: isCasting }));
			queue.drawLocalShadows(renderer, shadowAtlas);
			renderer.setLocalShadows(shadowAtlas, 1);
			bindTarget();
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			renderer.setLocalShadows(null);
			return readTarget();
		};
		output.shadowList = [];
		for (const [materialName, material] of [["toon", toonMaterial], ["lit", litMaterial]]) {
			const reference = drawShadowed([shadowLight], material, true);
			output.shadowList.push({ name: materialName, ...compare(drawShadowed([...farLights, shadowLight], material, true), reference), unshadowed: compare(drawShadowed([...farLights, shadowLight], material, false), reference).differentCount });
		}
		output.glErrorList.push(gl.getError());

		// 6. 점광 유니폼을 직접 읽는 재질 조각.
		const readingMaterial = new ToonMaterial({ name: "manyLightReading", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.emission += pointLightColors[0] * 0.0; }" });
		output.readingList = [];
		const readingReference = drawScene("mesh", readingMaterial, lightSetList);
		for (const pathName of ["mesh", "instanced"]) {
			renderer.setPointLights(pathName === "mesh" ? lightList : lightList.slice(0, 1).concat(farLights));
			const objects = pathName === "mesh" ? objectList : objectList.slice(0, 48);
			const listed = drawScene(pathName, readingMaterial, null, objects);
			let reference = readingReference;
			if (pathName === "instanced") {
				renderer.setPointLights(lightList.slice(0, 1));
				reference = drawScene(pathName, readingMaterial, null, objects);
			}
			output.readingList.push({ name: pathName, ...compare(listed.pixels, reference.pixels) });
		}

		// 7. 빛이 멀어지며 빠지기.
		renderer.setPointLights([]);
		let previous = null;
		output.stepMaximum = 0;
		output.stepPeak = 0;
		for (let step = 0; step <= 60; ++step) {
			renderer.setPointLights([{ position: [-3.5 + step * 0.05, 1, 0], color: [1, 1, 1], intensity: 1, range: 1.5 }, ...farLights]);
			const { pixels } = drawScene("queue", litMaterial);
			if (previous !== null) {
				const change = compare(pixels, previous);
				output.stepMaximum = Math.max(output.stepMaximum, change.maximumDifference);
				output.stepPeak = Math.max(output.stepPeak, change.maximumValue);
			}
			previous = pixels;
		}

		// 8. 둘째 블록의 빛.
		const paddedLights = Array.from({ length: 300 }, (unused, index) => ({ position: [100 + index, 0, 0], color: [1, 1, 1], intensity: 1, range: 1 }));
		renderer.setPointLights([...paddedLights, ...lightList]);
		const padded = drawScene("queue", toonMaterial);
		renderer.setPointLights(lightList);
		output.padded = compare(padded.pixels, drawScene("queue", toonMaterial).pixels);
		renderer.setPointLights(Array.from({ length: 600 }, () => ({ position: [0, 0, 0] })));
		output.keptCount = renderer.getLightSet().getLightEnvironment().getPointLights().length;
		output.glErrorList.push(gl.getError());

		// 9. 스킨 모형. (공통 길과, 유니폼을 거는 함수를 덮어써 받은 셰이더로 그리는 길)
		class CustomSkinnedModelRenderer extends SkinnedModelRenderer {
			applyMorphUniforms(...parameterList) {
				return super.applyMorphUniforms(...parameterList);
			}
		}
		const foxMatrix = Matrix4.createPerspective(Math.PI / 3, WIDTH / HEIGHT, 0.1, 2000);
		foxMatrix.multiply(Matrix4.createLookAt(Vector3.create(110, 50, 0), Vector3.create(0, 40, 0), Vector3.up()));
		const foxLight = { position: [90, 110, 30], color: [1, 0.8, 0.6], intensity: 1, range: 400, decay: 0, castsShadow: true };
		output.foxList = [];
		for (const [name, rendererClass] of [["common", SkinnedModelRenderer], ["custom", CustomSkinnedModelRenderer]]) {
			const skinnedRenderer = new rendererClass(gl);
			const fox = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", skinnedRenderer);
			fox.playAnimation("Walk", 0);
			fox.update(0.4);
			const environment = skinnedRenderer.getLightEnvironment();
			environment.setLight([0, -1, 0], [0, 0, 0], [0.05, 0.05, 0.05], [0.05, 0.05, 0.05]);
			const casterMatrix = Matrix4.createTranslation(60, 82, 20);
			casterMatrix.multiply(Matrix4.createScale(40, 40, 40));
			const drawFox = (lights, isShadowed) => {
				environment.setPointLights(lights);
				if (isShadowed) {
					shadowAtlas.updateLights(environment.getPointLights());
					renderer.beginShadowAtlasPass(shadowAtlas);
					for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
						renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
						renderer.drawMesh(tileMesh, casterMatrix, {});
					}
					renderer.endShadowPass();
				}
				environment.setShadowAtlas(isShadowed ? shadowAtlas : null, 1);
				bindTarget();
				gl.enable(gl.DEPTH_TEST);
				skinnedRenderer.draw(fox, foxMatrix.getElements(), Matrix4.createIdentity().getElements(), 110, 50, 0);
				return readTarget();
			};
			const dark = drawFox([], false);
			const reference = drawFox([foxLight], false);
			const shadowReference = drawFox([foxLight], true);
			output.foxList.push({ name: name, ...compare(drawFox([...farLights, foxLight], false), reference), litCount: compare(reference, dark).differentCount, shadowedCount: compare(shadowReference, reference).differentCount, shadowDifference: compare(drawFox([foxLight, ...farLights], true), shadowReference).maximumDifference });
		}
		output.glErrorList.push(gl.getError());

		// 10. 영구 인스턴스 버퍼. (버퍼 전체가 물체 하나)
		const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
		const bufferData = new Float32Array(16 * 6);
		for (let index = 0; index < 6; ++index) {
			bufferData.set(objectList[index].matrix.getElements(), index * 16);
		}
		const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, bufferData);
		output.bufferList = [];
		for (const [name, material] of [["toon", toonMaterial], ["lit", litMaterial]]) {
			const drawBuffer = (lights) => {
				renderer.setPointLights(lights);
				bindTarget();
				renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
				renderer.drawMeshInstanceBuffer(sphereMesh, instanceBuffer, 6, { material: material });
				renderer.endFrame();
				return readTarget();
			};
			output.bufferList.push({ name: name, ...compare(drawBuffer([...farLights, ...lightList.slice(0, 5)]), drawBuffer(lightList.slice(0, 5))) });
		}

		// 11. 맡겨 짓는 동안. (첫 프레임은 지어 둔 보통 몸에 고른 빛을 모아 올려 그린다)
		renderer.setAsyncProgramBuild(true);
		const asyncMaterial = new ToonMaterial({ name: "manyLightAsync", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor *= 0.9; }" });
		renderer.prepareMaterial(asyncMaterial);
		const asyncReference = drawScene("mesh", asyncMaterial, lightSetList);
		renderer.setPointLights(lightList);
		output.asyncFirst = compare(drawScene("mesh", asyncMaterial).pixels, asyncReference.pixels);
		await new Promise((resolve) => setTimeout(resolve, 1500));
		output.asyncLast = compare(drawScene("queue", asyncMaterial).pixels, asyncReference.pixels);
		renderer.setAsyncProgramBuild(false);

		// 12. 카메라 상대 그리기. (렌더 원점을 뺀 자리로 고른다)
		output.relativeList = [];
		for (const [name, material] of [["toon", toonMaterial], ["lit", litMaterial]]) {
			const reference = drawScene("queue", material);
			renderer.setCameraRelativeRendering(true);
			output.relativeList.push({ name: name, ...compare(drawScene("queue", material).pixels, reference.pixels) });
			renderer.setCameraRelativeRendering(false);
		}

		// 14. 미리 짓기. (새 재질 둘을 담은 줄을 미리 지으면 첫 그리기가 짓는 것이 없다)
		let linkCount = 0;
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			linkCount += 1;
			originalLinkProgram(program);
		};
		renderer.setPointLights(lightList);
		const prewarmQueue = new DrawQueue3D();
		const surfaceChunk = "void applySurface(inout ToonSurface surface) { surface.baseColor *= 0.8; }";
		for (const material of [new ToonMaterial({ name: "manyLightPrewarm", surfaceChunk: surfaceChunk }), new LitMaterial({ name: "manyLightPrewarmLit", baseColorFactor: [0.5, 0.5, 0.5], opacity: 0.5 })]) {
			prewarmQueue.addMesh(sphereMesh, objectList[3].matrix, { material: material });
		}
		await renderer.prewarmDrawQueue(prewarmQueue).wait();
		output.prewarmLinkCount = linkCount;
		linkCount = 0;
		bindTarget();
		prewarmQueue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		output.drawLinkCount = linkCount;
		gl.linkProgram = originalLinkProgram;
		output.glErrorList.push(gl.getError());
		renderer.destroy();

		// 13. 3D 씬 파일. (빛 40 개 가운데 물체에 닿는 마지막 하나가 그 빛 하나만 적은 씬과 같다, 점광 그림자까지)
		const drawSceneFile = async (pointLights) => {
			const sceneLight = { sunColor: [0, 0, 0], skyColor: [0.02, 0.02, 0.02], groundColor: [0.02, 0.02, 0.02], pointLights: pointLights };
			const data = { kind: "scene3d", version: 1, light: sceneLight, cameras: [{ name: "main", eyePosition: [0, 3, 5], targetPosition: [0, 0.5, 0] }], materials: [{ name: "lit", type: "lit" }], objects: [{ name: "floor", mesh: { type: "box", width: 6, height: 0.1, depth: 6 }, material: "lit" }, { name: "ball", mesh: { type: "sphere", radius: 0.5 }, position: [0, 1, 0], material: "lit" }] };
			const scene = await Scene3D.createFromFiles(gl, JSON.stringify(data), async () => null);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, WIDTH, HEIGHT);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			scene.draw();
			const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			scene.destroy();
			return pixels;
		};
		const sceneFileLight = { position: [0.6, 3, 0.4], color: [1, 0.8, 0.5], intensity: 5, range: 8, castsShadow: true };
		output.sceneFile = compare(await drawSceneFile([...farLights, ...farLights.slice(0, 9), sceneFileLight]), await drawSceneFile([sceneFileLight]));
		output.glErrorList.push(gl.getError());
		return output;
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

console.log(JSON.stringify(result, null, 1));
check(result.maximumTouchingCount <= 8, "정답의 물체마다 닿는 빛이 여덟 이하 (" + result.maximumTouchingCount + ")");
for (const path of result.pathList) {
	check(path.maximumValue > 0.2, path.name + " 장면이 빛남 (" + path.maximumValue + ")");
	check(path.maximumDifference <= path.maximumValue * 0.002, path.name + " 물체마다의 정답과 같음 (" + path.maximumDifference + ")");
	checkEqual(path.drawCallCount, path.singleDrawCallCount, path.name + " 드로우콜 수가 점광 하나일 때와 같음");
	check(path.culledPointLightCount > 0, path.name + " 거른 점광 수를 셈함");
}
check(result.sum.maximumDifference <= result.sum.maximumValue * 0.005, "빛마다 따로 더한 그림과 같음 (" + result.sum.maximumDifference + ")");
for (const crowd of result.crowdList) {
	checkEqual(crowd.strongestCount, crowd.limit, "정답의 빛 수");
	check(crowd.maximumValue > 0.2 && crowd.maximumDifference <= crowd.maximumValue * 0.002, "한도 " + crowd.limit + " 이면 센 것부터 그 수만 걸림 (" + crowd.maximumDifference + ")");
}
checkEqual(result.zeroLimit, 0, "한도 0 이면 점광이 없음");
for (const shadow of result.shadowList) {
	check(shadow.maximumDifference <= shadow.maximumValue * 0.002, shadow.name + " 여덟째 뒤의 빛의 그림자 (" + shadow.maximumDifference + ")");
	check(shadow.unshadowed > 300, shadow.name + " 그림자가 보임 (" + shadow.unshadowed + ")");
}
for (const reading of result.readingList) {
	check(reading.maximumValue > 0.05 && reading.maximumDifference <= reading.maximumValue * 0.002, "유니폼을 읽는 재질 " + reading.name + " (" + reading.maximumDifference + ")");
}
check(result.stepMaximum < result.stepPeak * 0.25, "빛이 옮겨 가며 툭 튀지 않음 (" + result.stepMaximum + " / " + result.stepPeak + ")");
checkEqual(result.padded.differentCount, 0, "둘째 블록의 빛이 같은 값");
checkEqual(result.keptCount, 512, "장면의 한도");
for (const fox of result.foxList) {
	check(fox.litCount > 3000 && fox.maximumDifference <= fox.maximumValue * 0.002, "스킨 모형 " + fox.name + " (" + fox.maximumDifference + ")");
	check(fox.shadowedCount > 100 && fox.shadowDifference <= fox.maximumValue * 0.002, "스킨 모형의 점광 그림자 " + fox.name + " (" + fox.shadowDifference + ")");
}
for (const buffer of result.bufferList) {
	check(buffer.maximumValue > 0.2 && buffer.maximumDifference <= buffer.maximumValue * 0.002, "영구 인스턴스 버퍼 " + buffer.name + " (" + buffer.maximumDifference + ")");
}
check(result.asyncFirst.maximumDifference <= result.asyncFirst.maximumValue * 0.002, "맡겨 짓는 동안의 화면 (" + result.asyncFirst.maximumDifference + ")");
check(result.asyncLast.maximumDifference <= result.asyncLast.maximumValue * 0.002, "맡겨 지은 뒤의 화면 (" + result.asyncLast.maximumDifference + ")");
for (const relative of result.relativeList) {
	check(relative.maximumDifference <= relative.maximumValue * 0.01, "카메라 상대 그리기 " + relative.name + " (" + relative.maximumDifference + ")");
}
check(result.prewarmLinkCount > 0, "미리 지은 프로그램이 있음 (" + result.prewarmLinkCount + ")");
checkEqual(result.drawLinkCount, 0, "미리 지은 뒤 첫 그리기가 짓는 프로그램");
check(result.sceneFile.maximumValue > 60 && result.sceneFile.maximumDifference === 0, "점광 40 개의 3D 씬 파일 (" + result.sceneFile.maximumDifference + " / " + result.sceneFile.maximumValue + ")");
check(result.glErrorList.every((glError) => glError === 0), "GL 오류 없음 (" + result.glErrorList.join() + ")");
finish("manypointlightschrome");
