//==============================================================================
// 그림자 품질 항목 따름 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/shadowqualitychrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 엔진 대신 globalThis.vanillaEngine 에 품질 설정 하나를 걸고 그림자 판, 툰 렌더러, 스키닝 렌더러가 단계를 따르는지 본다.
// - ShadowMap, ShadowAtlas: 해상도를 주지 않으면 shadowResolution, localShadowResolution, localShadowTileResolution 을 그리기 입구에서 따르고(판을 다시 짓는다),
//   주거나 setResolution 을 부르면 따르지 않으며 setQualityFollowing 으로 다시 따른다.
// - ToonRenderer: shadowFilter 가 몸 프로그램 열쇠를 바꾸고(hard 는 TOON_NO_SOFT_SHADOW, PCSS 는 TOON_NO_SHADOW_COMPARE, pcf3x3 은 둘 다 없음),
//   shadowEnabled, localShadowEnabled 가 꺼지면 ToonDrawQueue 가 드리우개 패스를 건너뛰고, pointLightLimit 이 빛 묶음 한도가 된다. 설정 함수를 부르면 그 항목만 따르지 않는다.
// - 캐릭터 그림자 칸은 characterShadowResolution(낮음과 보통은 0 이라 칸이 없음)을, 그림자 꿰뚫음은 shadowPenetration 을 따르고, 설정 함수를 부르면 따르지 않는다.
// - PCSS 몸을 그린 뒤 그림자 유닛의 샘플러 객체가 풀려 있고 GL 오류가 없는지 본다.
// - SkinnedModelRenderer, HumanSkinRenderer: 거르기마다 다른 본 패스 프로그램(정의 SHADOW_FILTER_HARD, SHADOW_FILTER_PCSS)이 링크되고,
//   변형 이름이 없는 대체 원본은 어느 거르기든 처음 프로그램 그대로이며, shadowEnabled 를 따른다.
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
		response.end("<!doctype html><title>shadowquality</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const engine = await import("/import.js");
		const { ToonRenderer, ToonDrawQueue, MeshBuilder, createBoxGeometry, createSphereGeometry, ShadowMap, ShadowAtlas, SkinnedModelRenderer, HumanSkinRenderer, QualitySettings, QualityLevel, QualityItem, ShadowFilter, Camera3D, Matrix4, Vector3, readShadowFilterRadius, readShadowFilterSettings } = engine;
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const outcome = { errorList: [] };
		const readError = (label) => {
			const error = gl.getError();
			if (error !== 0) {
				outcome.errorList.push(label + " " + error);
			}
		};
		// 프로그램마다 조각 셰이더 소스, 그리기마다 묶인 프레임버퍼와 몸 소스. (linkProgram, useProgram, bindFramebuffer, 그리기 호출을 가로챈다)
		const fragmentSourceTable = new WeakMap();
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			for (const shader of gl.getAttachedShaders(program)) {
				if (gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER) {
					fragmentSourceTable.set(program, gl.getShaderSource(shader));
				}
			}
			return originalLinkProgram(program);
		};
		let currentProgram = null;
		let currentFramebuffer = null;
		let drawList = [];
		const originalUseProgram = gl.useProgram.bind(gl);
		gl.useProgram = (program) => {
			currentProgram = program;
			return originalUseProgram(program);
		};
		const originalBindFramebuffer = gl.bindFramebuffer.bind(gl);
		gl.bindFramebuffer = (target, framebuffer) => {
			if (target === gl.FRAMEBUFFER || target === gl.DRAW_FRAMEBUFFER) {
				currentFramebuffer = framebuffer;
			}
			return originalBindFramebuffer(target, framebuffer);
		};
		for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
			const original = gl[name].bind(gl);
			gl[name] = (...argumentList) => {
				const source = currentProgram !== null ? fragmentSourceTable.get(currentProgram) : undefined;
				drawList.push({ framebuffer: currentFramebuffer, bodySource: source !== undefined && source.includes("ToonLighting lighting = readLighting(surface);") ? source : null });
				return original(...argumentList);
			};
		}

		// 엔진이 없으면 따르지 않고 처음 값.
		delete globalThis.vanillaEngine;
		const standaloneShadowMap = new ShadowMap(gl);
		const standaloneShadowAtlas = new ShadowAtlas(gl);
		outcome.standalone = { shadowResolution: standaloneShadowMap.getResolution(), atlasResolution: standaloneShadowAtlas.getResolution(), atlasTileResolution: standaloneShadowAtlas.getTileResolution(), isFollowing: standaloneShadowMap.isQualityFollowing(QualityItem.shadowResolution) };
		standaloneShadowMap.destroy();
		standaloneShadowAtlas.destroy();
		outcome.filterRadius = { hard: readShadowFilterRadius(ShadowFilter.hard), pcf3x3: readShadowFilterRadius(ShadowFilter.pcf3x3), pcss16: readShadowFilterRadius(ShadowFilter.pcss16) };
		const lightMatrixElements = Matrix4.createOrthographic(-4, 4, -4, 4, 0.5, 20).getElements();
		outcome.filterSettings = { hard: readShadowFilterSettings(lightMatrixElements, 2048, ShadowFilter.hard), pcf3x3: readShadowFilterSettings(lightMatrixElements, 2048, ShadowFilter.pcf3x3), pcss16: readShadowFilterSettings(lightMatrixElements, 2048, ShadowFilter.pcss16), pcss32: readShadowFilterSettings(lightMatrixElements, 2048, ShadowFilter.pcss32) };

		// 엔진 자리에 품질 설정을 건다. (낮음에서 짓는다)
		const qualitySettings = new QualitySettings(QualityLevel.low, null, gl);
		globalThis.vanillaEngine = { getQualitySettings: () => qualitySettings, isCaptureTimeStepFixed: () => false };
		const shadowMap = new ShadowMap(gl);
		const fixedShadowMap = new ShadowMap(gl, 512);
		const shadowAtlas = new ShadowAtlas(gl);
		outcome.lowConstructed = { shadowResolution: shadowMap.getResolution(), fixedResolution: fixedShadowMap.getResolution(), isFixedFollowing: fixedShadowMap.isQualityFollowing(QualityItem.shadowResolution), atlasResolution: shadowAtlas.getResolution(), atlasTileResolution: shadowAtlas.getTileResolution() };

		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(6, 0.2, 5), Matrix4.createTranslation(0, -0.1, 0), "#a0a8b0", { hasOutline: false });
		builder.addPart(createSphereGeometry(0.6, 20, 14), Matrix4.createTranslation(0, 0.8, 0), "#e0c0a0", { hasOutline: false });
		const mesh = renderer.createMesh(builder.readArrays());
		const pointLightList = [];
		for (let index = 0; index < 6; ++index) {
			pointLightList.push({ position: [-2 + index * 0.8, 1.6, 1], color: [1, 0.8, 0.6], intensity: 1.5, range: 4, castsShadow: index === 0 });
		}
		renderer.setPointLights(pointLightList);
		renderer.setShadow(shadowMap, 0.8);
		shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
		renderer.setLocalShadows(shadowAtlas, 0.8);
		const camera = new Camera3D();
		camera.setPerspective(0.9, 0.1, 50);
		camera.setAspectRatio(canvas.width / canvas.height);
		camera.lookAt(Vector3.create(0, 2.4, 5), Vector3.create(0, 0.3, 0), Vector3.create(0, 1, 0));
		const queue = new ToonDrawQueue();
		queue.addMesh(mesh, Matrix4.createIdentity());
		// 한 프레임. (그림자 판, 점광 그림자, 본 그리기, 프레임마다 쓴 것)
		const drawFrame = (label) => {
			shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -1, -0.3), 5, 0.5, 30);
			drawList = [];
			queue.drawShadows(renderer, shadowMap);
			queue.drawLocalShadows(renderer, shadowAtlas);
			queue.draw(renderer, camera);
			readError(label);
			gl.activeTexture(gl.TEXTURE3);
			const shadowSampler = gl.getParameter(gl.SAMPLER_BINDING);
			gl.activeTexture(gl.TEXTURE0);
			const bodySourceList = drawList.filter((draw) => draw.bodySource !== null).map((draw) => draw.bodySource);
			return {
				shadowDraws: drawList.filter((draw) => draw.framebuffer !== null && draw.framebuffer === shadowMap.getFramebuffer()).length,
				localShadowDraws: drawList.filter((draw) => draw.framebuffer !== null && draw.framebuffer !== shadowMap.getFramebuffer()).length,
				noSoftShadow: bodySourceList.some((source) => source.includes("#define TOON_NO_SOFT_SHADOW")),
				noShadowCompare: bodySourceList.some((source) => source.includes("#define TOON_NO_SHADOW_COMPARE")),
				bodyDraws: bodySourceList.length,
				shadowResolution: shadowMap.getResolution(),
				atlasResolution: shadowAtlas.getResolution(),
				atlasTileResolution: shadowAtlas.getTileResolution(),
				pointLightLimit: renderer.getLightSet().getPointLightLimit(),
				shadowFilter: renderer.getShadowFilter(),
				isShadowEnabled: renderer.isShadowEnabled(),
				isLocalShadowEnabled: renderer.isLocalShadowEnabled(),
				isSamplerReleased: shadowSampler === null,
			};
		};
		outcome.levelList = [];
		for (const level of [QualityLevel.low, QualityLevel.medium, QualityLevel.high, QualityLevel.ultra]) {
			qualitySettings.setLevel(level);
			drawFrame(level + " first");
			outcome.levelList.push({ level, frame: drawFrame(level) });
		}
		// 낮음에서 해 그림자만 켜면 hard 거르기 몸. (부드러운 갈래를 지운다)
		qualitySettings.setLevel(QualityLevel.low);
		qualitySettings.setValue(QualityItem.shadowEnabled, true);
		drawFrame("low hard first");
		outcome.lowHard = drawFrame("low hard");
		qualitySettings.clearValue(QualityItem.shadowEnabled);
		// 고정 해상도 판은 따르지 않는다. (단계를 바꿔도 512)
		fixedShadowMap.beginRender();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		outcome.fixedAfterLevels = fixedShadowMap.getResolution();

		// 설정 함수를 부르면 그 항목만 따르지 않는다.
		qualitySettings.setLevel(QualityLevel.medium);
		renderer.setShadowFilter(ShadowFilter.pcss32);
		renderer.setPointLightLimit(2);
		shadowMap.setResolution(256);
		shadowAtlas.setResolution(512, 128);
		const followingAfterSet = { shadowFilter: renderer.isQualityFollowing(QualityItem.shadowFilter), shadowEnabled: renderer.isQualityFollowing(QualityItem.shadowEnabled), pointLightLimit: renderer.isQualityFollowing(QualityItem.pointLightLimit), shadowResolution: shadowMap.isQualityFollowing(QualityItem.shadowResolution), atlasResolution: shadowAtlas.isQualityFollowing(QualityItem.localShadowResolution) };
		qualitySettings.setLevel(QualityLevel.low);
		drawFrame("kept first");
		outcome.kept = { following: followingAfterSet, frame: drawFrame("kept") };
		for (const item of [QualityItem.shadowFilter, QualityItem.pointLightLimit]) {
			renderer.setQualityFollowing(item, true);
		}
		shadowMap.setQualityFollowing(QualityItem.shadowResolution, true);
		shadowAtlas.setQualityFollowing(QualityItem.localShadowResolution, true);
		shadowAtlas.setQualityFollowing(QualityItem.localShadowTileResolution, true);
		qualitySettings.setLevel(QualityLevel.ultra);
		drawFrame("refollowed first");
		outcome.refollowed = drawFrame("refollowed");
		renderer.setShadowEnabled(false);
		renderer.setLocalShadowEnabled(false);
		outcome.disabledBySetter = drawFrame("disabled");

		// 스키닝 렌더러. (거르기마다 본 패스 프로그램, 대체 원본은 그대로, shadowEnabled 따름)
		const isLinked = (shaderProgram) => gl.getProgramParameter(shaderProgram.getProgram(), gl.LINK_STATUS) === true;
		const skinned = new SkinnedModelRenderer(gl);
		const plainSource = "#version 300 es\nprecision highp float;\nout vec4 outputColor;\nvoid main() {\n\toutputColor = vec4(1.0);\n}\n";
		const plain = new SkinnedModelRenderer(gl, plainSource);
		const human = new HumanSkinRenderer(gl);
		outcome.skinned = [];
		for (const level of [QualityLevel.low, QualityLevel.medium, QualityLevel.high, QualityLevel.ultra]) {
			qualitySettings.setLevel(level);
			const entry = { level };
			for (const [name, skinnedRenderer] of [["skinned", skinned], ["plain", plain], ["human", human]]) {
				const isShadowEnabled = skinnedRenderer.isShadowEnabled();
				const activeProgram = skinnedRenderer.getActiveShaderProgram();
				const source = fragmentSourceTable.get(activeProgram.getProgram());
				entry[name] = { filter: skinnedRenderer.getShadowFilter(), isShadowEnabled, isBase: activeProgram === skinnedRenderer.getShaderProgram(), isLinked: isLinked(activeProgram), hasHard: source.includes("#define SHADOW_FILTER_HARD"), hasPcss: source.includes("#define SHADOW_FILTER_PCSS") };
			}
			outcome.skinned.push(entry);
		}
		skinned.setShadowFilter(ShadowFilter.hard);
		skinned.setShadowEnabled(true);
		qualitySettings.setLevel(QualityLevel.ultra);
		outcome.skinnedKept = { filter: skinned.getShadowFilter(), isFilterFollowing: skinned.isQualityFollowing(QualityItem.shadowFilter), isEnabledFollowing: skinned.isQualityFollowing(QualityItem.shadowEnabled), isHumanFilterFollowing: human.isQualityFollowing(QualityItem.shadowFilter), isHumanSampleCountFollowing: human.isQualityFollowing(QualityItem.skinShadowSampleCount) };
		readError("skinned");

		// 캐릭터 그림자 칸과 그림자 꿰뚫음. (칸을 켠 판과 새 렌더러)
		qualitySettings.setLevel(QualityLevel.medium);
		const characterMap = new ShadowMap(gl, 256);
		const beforeEnabled = characterMap.getCharacterResolution();
		characterMap.setCharacterShadowEnabled(true);
		const characterRenderer = new ToonRenderer(gl);
		const readCharacter = () => {
			characterRenderer.setShadow(characterMap, 0.8);
			queue.drawShadows(characterRenderer, characterMap);
			characterMap.followQualitySettings(); // 낮음은 해 그림자를 꺼 줄이 패스를 건너뛰니 바로 따르게 한다.
			return { resolution: characterMap.getResolution(), characterResolution: characterMap.getCharacterResolution(), isExtinctionEnabled: characterRenderer.isShadowExtinctionEnabled() };
		};
		outcome.character = { beforeEnabled: beforeEnabled, isFollowing: characterMap.isQualityFollowing(QualityItem.characterShadowResolution) && characterRenderer.isQualityFollowing(QualityItem.shadowPenetration), levelList: [] };
		for (const level of [QualityLevel.low, QualityLevel.medium, QualityLevel.high, QualityLevel.ultra]) {
			qualitySettings.setLevel(level);
			outcome.character.levelList.push(readCharacter());
		}
		characterMap.setCharacterResolution(512);
		characterRenderer.setShadowExtinctionEnabled(true);
		qualitySettings.setLevel(QualityLevel.low);
		outcome.character.kept = readCharacter();
		outcome.character.isKeptFollowing = characterMap.isQualityFollowing(QualityItem.characterShadowResolution) || characterRenderer.isQualityFollowing(QualityItem.shadowPenetration);
		characterMap.setQualityFollowing(QualityItem.characterShadowResolution, true);
		characterRenderer.setQualityFollowing(QualityItem.shadowPenetration, true);
		outcome.character.refollowed = readCharacter();
		characterMap.setCharacterResolution(8);
		outcome.character.tooSmall = characterMap.getCharacterResolution();
		characterMap.setCharacterResolution(100000);
		outcome.character.limited = characterMap.getCharacterResolution() + characterMap.getResolution() <= gl.getParameter(gl.MAX_TEXTURE_SIZE) && characterMap.getCharacterResolution() > 0;
		characterMap.setCharacterShadowEnabled(false);
		outcome.character.disabled = characterMap.getCharacterResolution();
		characterMap.destroy();
		readError("character");
		delete globalThis.vanillaEngine;
		return outcome;
	});
}
finally {
	await browser.close();
	server.close();
}

checkEqual(result.errorList.length, 0, "GL 오류 " + result.errorList.join(", "));
checkEqual(result.standalone.shadowResolution, 2048, "엔진이 없으면 해 그림자 2048");
checkEqual(result.standalone.atlasResolution, 2048, "엔진이 없으면 아틀라스 2048");
checkEqual(result.standalone.atlasTileResolution, 1024, "엔진이 없으면 칸 1024");
checkEqual(result.filterRadius.hard, 1, "hard 치우침 반지름");
checkEqual(result.filterRadius.pcf3x3, 1.5, "pcf3x3 치우침 반지름");
checkEqual(result.filterRadius.pcss16, 1.5, "PCSS 치우침 반지름");
checkEqual(result.filterSettings.hard.join(","), "0,1,0,0", "hard 거르기 값");
checkEqual(result.filterSettings.pcf3x3.join(","), "1,9,0,0", "pcf3x3 거르기 값");
checkEqual(result.filterSettings.pcss16[0], 2, "PCSS 셈 번호");
checkEqual(result.filterSettings.pcss16[1], 16, "PCSS 16 표본");
checkEqual(result.filterSettings.pcss32[1], 32, "PCSS 32 표본");
check(result.filterSettings.pcss16[2] > 0 && result.filterSettings.pcss16[3] === 16, "PCSS 반그림자 배율과 상한 " + result.filterSettings.pcss16.join(","));
checkEqual(result.lowConstructed.shadowResolution, 1024, "낮음에서 지은 해 그림자 판");
checkEqual(result.lowConstructed.fixedResolution, 512, "해상도를 준 판");
checkEqual(result.lowConstructed.isFixedFollowing, false, "해상도를 준 판은 따르지 않음");
checkEqual(result.lowConstructed.atlasResolution, 1024, "낮음에서 지은 아틀라스");
checkEqual(result.lowConstructed.atlasTileResolution, 512, "낮음에서 지은 칸");
const expectedLevelList = [
	{ level: "low", shadowResolution: 1024, atlasResolution: 1024, atlasTileResolution: 512, pointLightLimit: 4, shadowFilter: "hard", isShadowEnabled: false, isLocalShadowEnabled: false, noSoftShadow: false, noShadowCompare: false },
	{ level: "medium", shadowResolution: 2048, atlasResolution: 2048, atlasTileResolution: 1024, pointLightLimit: 8, shadowFilter: "pcf3x3", isShadowEnabled: true, isLocalShadowEnabled: true, noSoftShadow: false, noShadowCompare: false },
	{ level: "high", shadowResolution: 2048, atlasResolution: 2048, atlasTileResolution: 1024, pointLightLimit: 8, shadowFilter: "pcss16", isShadowEnabled: true, isLocalShadowEnabled: true, noSoftShadow: false, noShadowCompare: true },
	{ level: "ultra", shadowResolution: 4096, atlasResolution: 4096, atlasTileResolution: 2048, pointLightLimit: 8, shadowFilter: "pcss32", isShadowEnabled: true, isLocalShadowEnabled: true, noSoftShadow: false, noShadowCompare: true },
];
for (const [index, expected] of expectedLevelList.entries()) {
	const actual = result.levelList[index];
	checkEqual(actual.level, expected.level, "단계 차례");
	for (const key of Object.keys(expected)) {
		if (key !== "level") {
			checkEqual(actual.frame[key], expected[key], expected.level + " " + key);
		}
	}
	check(actual.frame.bodyDraws > 0, expected.level + " 몸을 그림");
	check(actual.frame.isSamplerReleased, expected.level + " 그림자 유닛의 샘플러 객체를 풂");
	if (expected.isShadowEnabled) {
		check(actual.frame.shadowDraws > 0, expected.level + " 해 그림자 드리우개를 그림");
		check(actual.frame.localShadowDraws > 0, expected.level + " 점광 그림자 드리우개를 그림");
	}
	else {
		checkEqual(actual.frame.shadowDraws, 0, expected.level + " 해 그림자 드리우개 패스를 건너뜀");
		checkEqual(actual.frame.localShadowDraws, 0, expected.level + " 점광 그림자 드리우개 패스를 건너뜀");
	}
}
checkEqual(result.character.beforeEnabled, 0, "캐릭터 칸은 처음 꺼짐");
checkEqual(result.character.isFollowing, true, "캐릭터 칸과 꿰뚫음은 처음에 품질 항목을 따름");
checkEqual(result.character.levelList.map((entry) => entry.characterResolution).join(","), "0,0,1024,2048", "단계마다의 캐릭터 칸 해상도");
checkEqual(result.character.levelList.map((entry) => entry.isExtinctionEnabled).join(","), "false,true,true,true", "단계마다의 그림자 꿰뚫음");
checkEqual(result.character.levelList.map((entry) => entry.resolution).join(","), "256,256,256,256", "캐릭터 칸이 바뀌어도 장면 칸은 그대로");
checkEqual(result.character.kept.characterResolution + "," + result.character.kept.isExtinctionEnabled, "512,true", "설정 함수로 정한 값은 단계를 따르지 않음");
checkEqual(result.character.isKeptFollowing, false, "설정 함수는 따름을 끔");
checkEqual(result.character.refollowed.characterResolution + "," + result.character.refollowed.isExtinctionEnabled, "0,false", "다시 따르면 낮음의 값");
checkEqual(result.character.tooSmall, 0, "16 보다 작은 칸은 두지 않음");
checkEqual(result.character.limited, true, "두 칸의 합은 기기 텍스처 한도 안");
checkEqual(result.character.disabled, 0, "끄면 칸이 없음");
checkEqual(result.lowHard.noSoftShadow, true, "낮음에 해 그림자를 켜면 hard 몸 (TOON_NO_SOFT_SHADOW)");
checkEqual(result.lowHard.noShadowCompare, false, "hard 몸은 비교 샘플러");
check(result.lowHard.shadowDraws > 0, "낮음에 해 그림자를 켜면 드리우개를 그림");
checkEqual(result.fixedAfterLevels, 512, "고정 해상도 판은 단계를 따르지 않음");
checkEqual(result.kept.following.shadowFilter, false, "setShadowFilter 는 거르기 따름을 끔");
checkEqual(result.kept.following.shadowEnabled, true, "다른 항목은 그대로 따름");
checkEqual(result.kept.following.pointLightLimit, false, "setPointLightLimit 는 점광 한도 따름을 끔");
checkEqual(result.kept.following.shadowResolution, false, "setResolution 은 해 그림자 해상도 따름을 끔");
checkEqual(result.kept.following.atlasResolution, false, "setResolution 은 아틀라스 해상도 따름을 끔");
checkEqual(result.kept.frame.shadowFilter, "pcss32", "따르지 않는 거르기는 그대로");
checkEqual(result.kept.frame.pointLightLimit, 2, "따르지 않는 점광 한도는 그대로");
checkEqual(result.kept.frame.shadowResolution, 256, "따르지 않는 해 그림자 해상도는 그대로");
checkEqual(result.kept.frame.atlasResolution, 512, "따르지 않는 아틀라스 해상도는 그대로");
checkEqual(result.kept.frame.atlasTileResolution, 128, "따르지 않는 칸 해상도는 그대로");
checkEqual(result.kept.frame.isShadowEnabled, false, "따르는 해 그림자 받기는 낮음을 따름");
checkEqual(result.refollowed.shadowFilter, "pcss32", "다시 따르면 매우 높음의 거르기");
checkEqual(result.refollowed.pointLightLimit, 8, "다시 따르면 매우 높음의 점광 한도");
checkEqual(result.refollowed.shadowResolution, 4096, "다시 따르면 매우 높음의 해 그림자 해상도");
checkEqual(result.refollowed.atlasResolution, 4096, "다시 따르면 매우 높음의 아틀라스");
checkEqual(result.refollowed.atlasTileResolution, 2048, "다시 따르면 매우 높음의 칸");
checkEqual(result.refollowed.noShadowCompare, true, "다시 따르면 PCSS 몸");
checkEqual(result.disabledBySetter.shadowDraws, 0, "setShadowEnabled(false) 는 드리우개 패스를 건너뜀");
checkEqual(result.disabledBySetter.localShadowDraws, 0, "setLocalShadowEnabled(false) 는 점광 드리우개 패스를 건너뜀");
checkEqual(result.disabledBySetter.noShadowCompare, false, "받지 않으면 그림자 갈래를 모은 몸");
const expectedSkinnedList = [
	{ level: "low", filter: "hard", isShadowEnabled: false, hasHard: true, hasPcss: false },
	{ level: "medium", filter: "pcf3x3", isShadowEnabled: true, hasHard: false, hasPcss: false },
	{ level: "high", filter: "pcss16", isShadowEnabled: true, hasHard: false, hasPcss: true },
	{ level: "ultra", filter: "pcss32", isShadowEnabled: true, hasHard: false, hasPcss: true },
];
for (const [index, expected] of expectedSkinnedList.entries()) {
	const actual = result.skinned[index];
	for (const name of ["skinned", "human", "plain"]) {
		const entry = actual[name];
		checkEqual(entry.filter, expected.filter, expected.level + " " + name + " 거르기");
		checkEqual(entry.isShadowEnabled, expected.isShadowEnabled, expected.level + " " + name + " 그림자 받기");
		checkEqual(entry.isLinked, true, expected.level + " " + name + " 프로그램 링크");
		if (name === "plain") {
			checkEqual(entry.isBase, true, expected.level + " 변형 이름이 없는 원본은 처음 프로그램");
		}
		else {
			checkEqual(entry.isBase, !expected.hasHard && !expected.hasPcss, expected.level + " " + name + " 처음 프로그램인지");
			checkEqual(entry.hasHard, expected.hasHard, expected.level + " " + name + " SHADOW_FILTER_HARD");
			checkEqual(entry.hasPcss, expected.hasPcss, expected.level + " " + name + " SHADOW_FILTER_PCSS");
		}
	}
}
checkEqual(result.skinnedKept.filter, "hard", "setShadowFilter 뒤 스키닝 거르기는 그대로");
checkEqual(result.skinnedKept.isFilterFollowing, false, "setShadowFilter 는 스키닝 거르기 따름을 끔");
checkEqual(result.skinnedKept.isEnabledFollowing, false, "setShadowEnabled 는 스키닝 그림자 받기 따름을 끔");
checkEqual(result.skinnedKept.isHumanFilterFollowing, true, "사람 피부 렌더러도 거르기를 따름");
checkEqual(result.skinnedKept.isHumanSampleCountFollowing, true, "사람 피부 렌더러의 표본 수 따름은 그대로");
finish("shadowqualitychrome");
