//==============================================================================
// 재질 조각이 바꾼 표면 칸을 엔진 셈이 따르는지 크롬으로 보는 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/surfacefieldchrome.test.mjs)
// - 표면의 자리, UV, 노멀, 보는 쪽은 프로그램을 지을 때 전역 변수로 올라간다. (src/graphics3d/surfacefield.js) 표면을 베끼는 조각은 구조체 그대로 지어진다.
// - 같은 조각을 두 길로 그려 바이트까지 견준다. 뒤에 표면을 베끼는 한 줄(뜻은 같다)을 더하면 구조체 길이 된다.
//   칸마다 고치는 조각과 읽는 조각을 점광과 그 그림자, 안개, 반사 프로브, 라이트맵, 매트캡을 받는 장면에서 그린다. 고친 화면은 고치지 않은 화면과 달라야 한다. (엔진이 그 칸을 읽는다)
// - 툰, Lit, 피부, 옛 겉모습, Unlit 재질의 조각 셰이더에서 표면 구조체에 그 칸이 남지 않는지도 본다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const System = globalThis;
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>surfacefield</title><body></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath)) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
const pageErrorList = [];
let result = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => pageErrorList.push(String(error)));
	await gotoPage(page, `http://127.0.0.1:${server.address().port}/`);
	result = await page.evaluate(async () => {
		const { DrawQueue3D, LegacyLitMaterial, Lightmap, LitMaterial, Matrix4, MeshBuilder, ReflectionProbeGroup, ReflectionProbeRefresh, RenderTarget, ShadowAtlas, SkinMaterial, ToonMaterial, ToonRenderer, UnlitMaterial, Vector3, createBoxGeometry, createSphereGeometry } = await import("/import.js");
		const SIZE = 128;
		const gl = document.createElement("canvas").getContext("webgl2");
		const sourceList = [];
		const shaderSource = gl.shaderSource.bind(gl);
		gl.shaderSource = (shader, source) => {
			sourceList.push(source);
			shaderSource(shader, source);
		};
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		const target = new RenderTarget(gl, SIZE, SIZE, true, { depthBits: 24 });
		const createMesh = (geometry) => {
			const builder = new MeshBuilder();
			geometry.uvs1 = Array.from(geometry.uvs);
			builder.addPart(geometry, Matrix4.createIdentity(), "#c0c0c0", {});
			return renderer.createMesh(builder.readArrays());
		};
		const ball = createMesh(createSphereGeometry(1, 48, 32));
		const floor = createMesh(createBoxGeometry(6, 0.2, 6));
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		renderer.setLight([-0.4, -1, -0.3], [0.6, 0.6, 0.55], [0.2, 0.22, 0.28], [0.12, 0.1, 0.08]);
		renderer.setSpecular(0.6, 40, 0.3);
		renderer.setPointLights([{ position: [2, 3, 2.5], color: [1, 0.7, 0.4], intensity: 4, range: 9, castsShadow: true }]);
		lightEnvironment.setFog([0.4, 0.5, 0.7], 3, 9);
		const probeGroup = new ReflectionProbeGroup(gl, { resolution: 32 });
		const probe = probeGroup.addProbe({ refresh: ReflectionProbeRefresh.manual, position: [0, 1, 0], minimum: [-4, -2, -4], maximum: [4, 4, 4], blendDistance: 1, isBoxProjected: true });
		probeGroup.setProbeFaces(probe, [0, 1, 2, 3, 4, 5].map((face) => new Float32Array(32 * 32 * 4).map((value, index) => index % 4 === 3 ? 1 : ((index >> 2) % 32 >> 2) % 2 === 0 ? 0.2 + face * 0.1 : 0.05)), 32);
		lightEnvironment.setReflectionProbes(probeGroup);
		lightEnvironment.setLightmaps([Lightmap.createFromPixels(gl, 8, 8, new Float32Array(8 * 8 * 4).map((value, index) => index % 4 === 3 ? 1 : ((index >> 2) % 8 + ((index >> 2) >> 3)) % 3 * 0.3))]);
		renderer.getLightSet().getLightResponse().setLightmapDiffuse(true);
		const atlas = new ShadowAtlas(gl, 256, 256);
		atlas.updateLights(renderer.getLightSet().getPointLights());
		const shadowQueue = new DrawQueue3D();
		shadowQueue.addMesh(floor, Matrix4.createTranslation(0, -0.1, 0));
		shadowQueue.addMesh(ball, Matrix4.createTranslation(0, 1, 0));
		shadowQueue.drawLocalShadows(renderer, atlas);
		renderer.setLocalShadows(atlas, 1);
		const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([255, 60, 60, 255, 60, 255, 60, 255, 60, 60, 255, 255, 255, 255, 60, 255]) }, { isMipmapped: false });
		const viewMatrix = Matrix4.createLookAt(Vector3.create(3, 3, 5), Vector3.create(0, 0.4, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.8, 1, 0.1, 50);
		const draw = (createMaterial, chunks, options = {}) => {
			const material = createMaterial(chunks);
			target.bind();
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(floor, Matrix4.createTranslation(0, -0.1, 0), { material, ...options });
			renderer.drawMesh(ball, Matrix4.createTranslation(0, 1, 0), { material, ...options });
			renderer.endFrame();
			const pixels = new Uint8Array(SIZE * SIZE * 4);
			gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; ++index) {
				if (first[index] !== second[index]) {
					++count;
				}
			}
			return count;
		};
		const materialTable = {
			toon: { surfaceType: "ToonSurface", lightingType: "ToonLighting", create: (chunks) => new ToonMaterial(chunks), options: { matcapTexture, matcapStrength: 0.5, lightmapIndex: 0 } },
			lit: { surfaceType: "Surface", lightingType: "Lighting", create: (chunks) => new LitMaterial({ metallicFactor: 0.6, roughnessFactor: 0.25, ...chunks }), options: {} },
			litLightmap: { surfaceType: "Surface", lightingType: "Lighting", create: (chunks) => new LitMaterial({ metallicFactor: 0, roughnessFactor: 0.8, ...chunks }), options: { lightmapIndex: 0 } },
			skin: { surfaceType: "Surface", lightingType: "Lighting", create: (chunks) => new SkinMaterial({ baseColorFactor: [0.7, 0.5, 0.4], ...chunks }), options: {} },
			legacyLit: { surfaceType: "Surface", lightingType: "Lighting", create: (chunks) => new LegacyLitMaterial({ metallicFactor: 0.3, roughnessFactor: 0.4, ...chunks }), options: {} },
			unlit: { surfaceType: "Surface", lightingType: "Lighting", create: (chunks) => new UnlitMaterial(chunks), options: {} },
		};
		const bodyTable = {
			normal: "surface.normal = normalize(surface.normal + vec3(0.5, 0.2, 0.1));",
			viewDirection: "surface.viewDirection = normalize(surface.viewDirection + vec3(0.4, 0.0, 0.0));",
			worldPosition: "surface.worldPosition.xz += vec2(1.2, -0.7);",
			uv1: "surface.uv1 = surface.uv1.yx * 0.7;",
			read: "surface.baseColor *= 0.5 + 0.5 * vec3(fract(surface.uv.x * 9.0), fract(surface.localPosition.y * 5.0), fract(surface.worldPosition.z * 3.0));",
			helper: "bend(surface); surface.emission += readStripe(surface) * 0.2;",
		};
		const output = { differenceTable: {}, changedTable: {}, fieldList: [], errorList: [] };
		for (const [name, { surfaceType, lightingType, create, options }] of Object.entries(materialTable)) {
			const readChunks = (body, isCopied) => ({
				name,
				uniformChunk: `void bend(inout ${surfaceType} s) { s.normal = normalize(s.normal + vec3(0.0, 0.0, 0.6)); }\nfloat readStripe(${surfaceType} s) { return step(0.5, fract(s.uv.y * 6.0)); }\n`,
				surfaceChunk: `void applySurface(inout ${surfaceType} surface) { ${body}${isCopied ? ` ${surfaceType} copied = surface;` : ""} }`,
				lightChunk: `void applyLight(${surfaceType} surface, inout ${lightingType} lighting) { lighting.${name === "toon" ? "rim" : "direct"} += pow(1.0 - max(dot(surface.normal, surface.viewDirection), 0.0), 4.0) * 0.3; }`,
			});
			const plainPixels = draw(create, readChunks("", false), options);
			for (const [bodyName, body] of Object.entries(bodyTable)) {
				sourceList.length = 0;
				const liftedPixels = draw(create, readChunks(body, false), options);
				const liftedSource = sourceList.find((source) => source.includes(`struct ${surfaceType} {`)) ?? "";
				const structSource = liftedSource.slice(liftedSource.indexOf(`struct ${surfaceType} {`), liftedSource.indexOf("};", liftedSource.indexOf(`struct ${surfaceType} {`)));
				const leftList = ["vec3 normal;", "vec3 geometryNormal;", "vec3 localPosition;", "vec3 worldPosition;", "vec3 viewDirection;", "vec2 uv;", "vec2 uv1;"].filter((line) => structSource.includes(line));
				if (liftedSource === "" || leftList.length > 0) {
					output.fieldList.push(`${name}/${bodyName}: ${leftList.join(" ")}`);
				}
				sourceList.length = 0;
				const structPixels = draw(create, readChunks(body, true), options);
				if (!sourceList.some((source) => source.includes("vec3 worldPosition;\n	vec3 viewDirection;"))) {
					output.fieldList.push(`${name}/${bodyName}: 베낀 조각이 구조체 길이 아님`);
				}
				output.differenceTable[`${name}/${bodyName}`] = countDifferent(liftedPixels, structPixels);
				output.changedTable[`${name}/${bodyName}`] = countDifferent(liftedPixels, plainPixels);
				const error = gl.getError();
				if (error !== 0) {
					output.errorList.push(`${name}/${bodyName}: ${error}`);
				}
			}
		}
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}
checkEqual(pageErrorList.join(" | "), "", "페이지 오류 없음");
checkEqual(result.errorList.join(", "), "", "GL 오류 없음");
checkEqual(result.fieldList.join(", "), "", "올린 칸이 표면 구조체에 남지 않고, 표면을 베끼는 조각은 구조체 그대로");
// 엔진이 그 칸을 읽지 않는 재질. (Unlit 은 안개만 자리를 읽고, 피부는 둘째 UV 를 라이트맵에만 쓴다)
const UNREAD_NAME_LIST = ["unlit/normal", "unlit/viewDirection", "unlit/uv1", "lit/uv1", "skin/uv1", "legacyLit/uv1"];
for (const [name, difference] of System.Object.entries(result.differenceTable)) {
	checkEqual(difference, 0, name + ": 전역 변수로 올린 화면이 구조체 그대로인 화면과 바이트까지 같음");
	if (UNREAD_NAME_LIST.includes(name)) {
		checkEqual(result.changedTable[name], 0, name + ": 엔진이 읽지 않는 칸");
	}
	else {
		check(result.changedTable[name] > 200, name + ": 조각이 바꾼 값을 엔진이 따름 (다른 바이트 " + result.changedTable[name] + ")");
	}
}
console.log(System.Object.entries(result.changedTable).map(([name, count]) => name + " " + count).join(", "));
finish("surfacefieldchrome");
