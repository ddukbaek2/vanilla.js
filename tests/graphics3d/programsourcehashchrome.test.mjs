//==============================================================================
// 3D 셰이더 프로그램 소스 해시 표 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/programsourcehashchrome.test.mjs [--write] [--compare <러스트 표 경로>])
// - 엔진이 짓는 3D 셰이더 프로그램의 마지막 GLSL 글(정점, 조각)을 떠서 SHA-256 해시를 tests/graphics3d/testdata/programsourcehash.json 과 견준다.
//   구조를 바꾸는 일(재질 바탕, Shader 와 프로그램 캐시 떼기, 조명 체계 가르기, 렌더러와 그리기 줄 나누기)이 셰이더 글을 한 글자도 바꾸지 않았는지 보는 시험이다.
// - 글을 일부러 바꾼 커밋은 --write 로 표를 다시 뽑아 같이 커밋한다. (표에 없는 이름, 표에만 있는 이름, 해시가 다른 이름을 찍고 실패한다)
// - --compare 에 러스트 판의 표(vanilla-engine tests/assets/programsourcehash.json)를 주면 이름마다 두 엔진의 해시를 견주어 다른 이름을 찍는다. (실패로 치지 않는다)
// - --dump <폴더> 를 주면 이름마다 정점과 조각 글을 <이름의 / 를 _ 로>.vert, .frag 로 쓴다. (표와 다를 때 글을 견줄 때, 러스트 판 VANILLA_DUMP_PROGRAM_SOURCE 와 같은 꼴)
// - 떠내는 것:
//   - GL 없이 소스를 주는 함수: ToonRenderer.readProgramSources(기본, 선형 색 공간, 모서리 어둠, 모프, 알파 시험 그림자, 그리기 낱말 하나씩 끔, 빛 낱말 하나씩 끔, 모두 끔, LOD 교차 페이드 칸의 넷, 더하는 갈래 하나씩 켬(빛 쪽 rampRows, specularRamp 와 그 둘을 선형 색 공간에서 같이, rampRowControl 은 rampRows 와, 그리기 쪽 matcapTransform, matcapNormalTexture, hatching, parallax, emissionAnimation, 빛 쪽 rimShade, backlight), 디졸브(몸, 바깥선, 그림자 깊이 둘 모두, 선형과 모프와 LOD 교차 페이드, 셰이더 조각 재질), 캐릭터 그림자 칸과 그림자 꿰뚫음(하나씩, 같이, 거르기 셋), 인스턴스 꼴, 셰이더 조각 재질),
//     ToonRenderer.readOutlineProgramSources(바깥선 갈래 하나씩 켬, 모두 켬, 선형, 모프와 LOD 교차 페이드, 셰이더 조각 재질),
//     ToonRenderer.readFakeShadowProgramSources 와 readHairShadowProgramSources(기본, 선형, 알파 시험, 디졸브, 둘 다 켠 모프와 LOD 교차 페이드, 인스턴스 꼴, 셰이더 조각 재질, LitMaterial 의 알파 시험과 디졸브),
//     ToonScreenOutline.readProgramSources(감마, 선형, 모프)와 readDissolveProgramSources(기본, 모프), readSurfaceProgramSources(양면, 알파 시험, 모프나 디졸브와 같이), readMaterialProgramSources(재질 판, 텍스처를 읽는 것과 읽지 않는 것), ToonVfx.readProgramSources().
//     SkyRenderer.readProgramSources(원본 꼴 넷, 선형), 셰이더를 든 재질의 메시 꼴 "vanilla/litMesh"(빈 것, 모두 켠 것, 키워드 하나씩, 환경 바탕빛과 반사, 화면 공간 반사가 바꿀 몫, 라이트 프로브와 반사 프로브, 라이트맵, PCSS, 선형, 모서리 어둠, 모프, 디더, 인스턴스 꼴, 그림자 깊이, 재질 조각)와 옛 겉모습 "vanilla/legacyLit"(꼴 없는 그리기 plainDraw 와 아닌 것마다 그림자 거르기, 추가 빛, 칸과 꿰뚫음, 환경, 프로브, 라이트맵, 선형, 깊이)과 "vanilla/unlit".
//     사람 피부의 메시 꼴 "vanilla/skinMesh"(빈 것, 키워드 하나씩, 부위마다, 환경과 프로브와 라이트맵, 그림자 깊이, 표면 아래 흐림 패스, 재질 조각)와 스킨 모형 꼴 "vanilla/skin"(부위마다).
//   - 헤드리스 크롬(창을 띄우지 않는다)의 WebGL2 에서 지을 때 링크한 프로그램(linkProgram 을 가로채 붙은 셰이더의 소스를 읽는다):
//     SkinnedModelRenderer(셰이더를 주지 않은 것이 생성 때 짓는 둘, "vanilla/lit" 을 준 것의 기본과 추가 빛 변형과 환경 변형과 프로브 변형과 라이트맵 변형), EnvironmentMap 과 ReflectionProbeGroup 짓기, HumanSkinRenderer, BloomEffect, MultiLevelBloomEffect, AmbientOcclusionEffect, SubsurfaceScatteringEffect 생성,
//     ToonPostProcess 생성(감마, 선형)과 톤 매핑 곡선 넷, 색 표, FXAA, 글레어, 후처리 뒤 그리기, 알파 출력, 다단 블룸, 블룸 해상도 배율, 모서리 어둠을 켠 프레임, 캡슐 가림(GTAO 와 함께, 캡슐만)을 건 프레임, 가벼운 방식의 모서리 어둠을 캡슐 없이와 함께 켠 프레임, 깊이 림을 켠 프레임, 화면 공간 반사를 켠 프레임, 재질의 텍스처를 따르는 화면 공간 반사의 패스.
//     단계마다 새로 링크한 짝을 해시 차례로 늘어놓아 '단계 이름/번호' 로 적는다. (짓는 차례가 바뀌어도 같은 글이면 같은 표)
// - 조각 셰이더의 구조체 이름도 본다. 아드레노(Adreno 660, 크롬 159)는 조각 셰이더의 구조체를 highp 여도 16 비트 실수로 담아, 자리나 깊이를 담으면 그 기기에서만 화면이 깨진다.
// - 러스트 판 src/graphics3d/programsourcehashtests.rs 가 같은 이름으로 같은 것을 떠낸다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const System = globalThis;
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const tablePath = path.join(repositoryPath, "tests/graphics3d/testdata/programsourcehash.json");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
const FRAGMENT_STRUCT_NAME_LIST = ["Reflector", "Surface", "Indirect", "Lighting", "ToonSurface", "ToonLighting", "SkinSurface", "SkinLighting"]; // 조각 셰이더가 써도 되는 구조체.
const argumentList = process.argv.slice(2);
const isWriting = argumentList.includes("--write");
const compareIndex = argumentList.indexOf("--compare");
const comparePath = compareIndex >= 0 ? argumentList[compareIndex + 1] : null;
const dumpIndex = argumentList.indexOf("--dump");
const dumpPath = dumpIndex >= 0 ? path.resolve(argumentList[dumpIndex + 1]) : null;

//==============================================================================
// 글의 SHA-256. (UTF-8 바이트, 16 진 소문자)
//==============================================================================
function readSha256(text) {
	return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

//==============================================================================
// 표 글 짓기. (이름 차례, 한 줄에 하나, 러스트 판과 같은 꼴)
//==============================================================================
function writeTableText(programTable) {
	const nameList = System.Object.keys(programTable).sort();
	const lineList = nameList.map((name) => "\t\t" + JSON.stringify(name) + ": " + JSON.stringify(programTable[name]));
	return "{\n\t\"programs\": {\n" + lineList.join(",\n") + "\n\t}\n}\n";
}

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>programsourcehash</title><body><canvas id=\"canvas\" width=\"64\" height=\"48\"></canvas></body>");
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
let sourceTable = null;
let pageErrorList = [];
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	sourceTable = await page.evaluate(async () => {
		const vanilla = await import("/import.js");
		const { LitMaterial, ShadowAtlas, ShadowFilter, ShaderLibrary, ToonRenderer, ToonScreenOutline, ToonVfx, ToonMaterial, ToonInstanceLayout, ColorSpace, SkinnedModelRenderer, HumanSkinRenderer, BloomEffect, MultiLevelBloomEffect, AmbientOcclusionEffect, SubsurfaceScatteringEffect, ToonPostProcess, Matrix4, Vector3 } = vanilla;
		const table = {};
		// 소스 짝 적기. (이름 → [정점, 조각])
		const addSources = (prefix, sourceList, nameList) => {
			for (let index = 0; index < sourceList.length; ++index) {
				const name = nameList !== undefined ? nameList[index] : String(index);
				table[prefix + "/" + name] = [sourceList[index].vertexShader, sourceList[index].fragmentShader];
			}
		};
		const TOON_SET_NAMES = ["solid", "outline", "depth", "depthalphatest"];
		const DRAW_FEATURE_NAMES = ["baseTexture", "emissiveTexture", "decalTexture", "matcap", "angelRing", "shadow", "normalMap", "boxProjection", "maskTexture", "shadeColorTexture", "faceShadowTexture", "hairHighlight", "hairShiftTexture", "alphaTest"];
		const LIGHT_FEATURE_NAMES = ["rampTexture", "shadeStops", "rim", "shadeRim", "intensityLimit", "pointSpot", "pointDecay", "pointRange", "pointLights", "specular"];
		// 그리기 낱말 비트는 툰 셰이더가 준다. (프로그램 칸 비트 14, 30 을 건너뛰니 자리 i 가 비트 i 라고 셈하지 않는다)
		const toonShader = ShaderLibrary.find("vanilla/toon");
		const drawFeatureBitList = DRAW_FEATURE_NAMES.map((name) => toonShader.readMaterialKeywordBit(name));
		const drawFeatureAll = drawFeatureBitList.reduce((mask, bit) => mask | bit, 0);
		const lightFeatureAll = (1 << LIGHT_FEATURE_NAMES.length) - 1;
		// 툰 렌더러. (GL 없이 짓는 소스)
		const gamma = ColorSpace.gamma;
		addSources("toon/default", ToonRenderer.readProgramSources(null, null, false, gamma), TOON_SET_NAMES);
		addSources("toon/linear", ToonRenderer.readProgramSources(null, null, false, ColorSpace.linear), TOON_SET_NAMES);
		addSources("toon/ambientocclusion", ToonRenderer.readProgramSources(null, null, true, gamma).slice(0, 1), TOON_SET_NAMES);
		addSources("toon/morph", ToonRenderer.readProgramSources(null, null, false, gamma, true), TOON_SET_NAMES);
		addSources("toon/shadowalphatest", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll, lightFeatureAll, true).slice(3), ["depthalphatest"]);
		for (let index = 0; index < DRAW_FEATURE_NAMES.length; ++index) {
			const sources = ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll & ~drawFeatureBitList[index], lightFeatureAll);
			addSources("toon/drawoff/" + DRAW_FEATURE_NAMES[index], sources.slice(0, 1), TOON_SET_NAMES);
		}
		for (let index = 0; index < LIGHT_FEATURE_NAMES.length; ++index) {
			const sources = ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll, lightFeatureAll & ~(1 << index));
			addSources("toon/lightoff/" + LIGHT_FEATURE_NAMES[index], sources.slice(0, 1), TOON_SET_NAMES);
		}
		addSources("toon/alloff", ToonRenderer.readProgramSources(null, null, false, gamma, false, 0, 0).slice(0, 1), TOON_SET_NAMES);
		addSources("toon/lodfade", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | 16384, lightFeatureAll, true), TOON_SET_NAMES);
		// 더하는 갈래는 켤 때만 몸 글에 들어간다. (drawFeatureAll 밖, 하나씩 켠 몸)
		for (const name of ["shadeGrade", "maximumBrightness", "vertexShade", "sunOverride"]) {
			const sources = ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | toonShader.readMaterialKeywordBit(name), lightFeatureAll);
			addSources("toon/drawon/" + name, sources.slice(0, 1), TOON_SET_NAMES);
		}
		// 빛 쪽 더하는 갈래도 켤 때만 들어간다. (lightFeatureAll 밖, 하나씩 켠 몸, rampRowControl 은 기대는 rampRows 와 같이)
		const rampRowsBit = toonShader.readSceneKeywordBit("rampRows");
		for (const name of ["rampRows", "specularRamp"]) {
			const sources = ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll, lightFeatureAll | toonShader.readSceneKeywordBit(name));
			addSources("toon/lighton/" + name, sources.slice(0, 1), TOON_SET_NAMES);
		}
		addSources("toon/drawon/rampRowControl", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | toonShader.readMaterialKeywordBit("rampRowControl"), lightFeatureAll | rampRowsBit).slice(0, 1), TOON_SET_NAMES);
		// 매트캡 꼴, 매트캡 전용 노멀 맵, 해칭, 시차, 빛남 애니메이션(그리기 쪽)과 림 그늘, 역광(빛 쪽)도 하나씩 켠 몸. (두 매트캡 갈래는 drawFeatureAll 의 matcap 과 같이)
		for (const name of ["matcapTransform", "matcapNormalTexture", "hatching", "parallax", "emissionAnimation"]) {
			const sources = ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | toonShader.readMaterialKeywordBit(name), lightFeatureAll);
			addSources("toon/drawon/" + name, sources.slice(0, 1), TOON_SET_NAMES);
		}
		for (const name of ["rimShade", "backlight", "environmentDiffuse", "lightProbeDiffuse"]) {
			const sources = ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll, lightFeatureAll | toonShader.readSceneKeywordBit(name));
			addSources("toon/lighton/" + name, sources.slice(0, 1), TOON_SET_NAMES);
		}
		for (const [name, nameList] of [["lightmapDiffuse", ["lightmapDiffuse"]], ["lightmapDirection", ["lightmapDiffuse", "lightmapDirection"]]]) {
			const sources = ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll, lightFeatureAll | toonShader.readSceneKeywordMask(nameList));
			addSources("toon/lighton/" + name, sources.slice(0, 1), TOON_SET_NAMES);
		}
		// 모서리 어둠의 색. (모서리 어둠 몸에만 들어간다, 기본, 환경 바탕빛과 선형 색 공간, 라이트맵과 같이)
		const occlusionColorBit = toonShader.readSceneKeywordBit("ambientOcclusionColor");
		addSources("toon/ambientocclusioncolor", ToonRenderer.readProgramSources(null, null, true, gamma, false, drawFeatureAll, lightFeatureAll | occlusionColorBit).slice(0, 1), TOON_SET_NAMES);
		addSources("toon/ambientocclusioncolor/environment", ToonRenderer.readProgramSources(null, null, true, ColorSpace.linear, false, drawFeatureAll, lightFeatureAll | occlusionColorBit | toonShader.readSceneKeywordBit("environmentDiffuse")).slice(0, 1), TOON_SET_NAMES);
		addSources("toon/ambientocclusioncolor/lightmap", ToonRenderer.readProgramSources(null, null, true, gamma, false, drawFeatureAll, lightFeatureAll | occlusionColorBit | toonShader.readSceneKeywordBit("lightmapDiffuse")).slice(0, 1), TOON_SET_NAMES);
		addSources("toon/lighton/rampRowsSpecularRamp", ToonRenderer.readProgramSources(null, null, false, ColorSpace.linear, false, drawFeatureAll, lightFeatureAll | rampRowsBit | toonShader.readSceneKeywordBit("specularRamp")).slice(0, 1), TOON_SET_NAMES);
		const instanceLayout = new ToonInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }, { name: "instanceLineId", size: 1 }, { name: "instanceGlow", size: 2 }]);
		addSources("toon/instance", ToonRenderer.readProgramSources(null, instanceLayout, false, gamma), TOON_SET_NAMES);
		const material = new ToonMaterial({
			name: "hashprobe",
			uniformChunk: "uniform float probeShift;\n",
			surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor *= 0.5 + probeShift; }",
			lightChunk: "void applyLight(ToonSurface surface, inout ToonLighting lighting) { lighting.rim *= 2.0; }",
			vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.x += vertex.localPosition.y * 0.2; }",
		});
		addSources("toon/material", ToonRenderer.readProgramSources(material, null, false, gamma), TOON_SET_NAMES);
		// 바깥선 갈래. (하나씩 켬, 모두 켬, 선형 색 공간에서 모두 켬, 모프와 LOD 교차 페이드 칸에서 모두 켬, 셰이더 조각 재질에서 모두 켬, 바깥선 낱말 비트는 1, 2, 4, 16)
		const OUTLINE_FEATURE_NAMES = ["outlineWidthTexture", "outlineColorTexture", "outlineBaseColor", "outlineVertexDepth"];
		const OUTLINE_FEATURE_BITS = [1, 2, 4, 16];
		for (let index = 0; index < OUTLINE_FEATURE_NAMES.length; ++index) {
			addSources("toon/outlineon/" + OUTLINE_FEATURE_NAMES[index], ToonRenderer.readOutlineProgramSources(null, null, gamma, false, false, OUTLINE_FEATURE_BITS[index]), ["outline"]);
		}
		const outlineFeatureAll = OUTLINE_FEATURE_BITS.reduce((mask, bit) => mask | bit, 0);
		addSources("toon/outlineon/all", ToonRenderer.readOutlineProgramSources(null, null, gamma, false, false, outlineFeatureAll), ["outline"]);
		addSources("toon/outlineon/alllinear", ToonRenderer.readOutlineProgramSources(null, null, ColorSpace.linear, false, false, outlineFeatureAll), ["outline"]);
		addSources("toon/outlineon/allmorphlodfade", ToonRenderer.readOutlineProgramSources(null, null, gamma, true, true, outlineFeatureAll), ["outline"]);
		addSources("toon/outlineon/allmaterial", ToonRenderer.readOutlineProgramSources(material, null, gamma, false, false, outlineFeatureAll), ["outline"]);
		// 디졸브. (그리기 낱말 하나가 몸, 바깥선, 그림자 깊이, 알파 시험 그림자 깊이를 모두 바꾼다, 바깥선은 다른 갈래와 모두 켠 것까지, 바깥선 낱말 비트 8)
		const dissolveBit = toonShader.readMaterialKeywordBit("dissolve");
		addSources("toon/dissolve", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | dissolveBit, lightFeatureAll, true), TOON_SET_NAMES);
		addSources("toon/dissolvelinear", ToonRenderer.readProgramSources(null, null, false, ColorSpace.linear, true, drawFeatureAll | 16384 | dissolveBit, lightFeatureAll, true), TOON_SET_NAMES);
		addSources("toon/dissolvematerial", ToonRenderer.readProgramSources(material, null, false, gamma, false, drawFeatureAll | dissolveBit, lightFeatureAll, true), TOON_SET_NAMES);
		addSources("toon/outlineon/alldissolve", ToonRenderer.readOutlineProgramSources(null, null, gamma, false, false, outlineFeatureAll | 8), ["outline"]);
		// 캐릭터 그림자 칸과 그림자 꿰뚫음. (하나씩 켠 몸, 같이 켠 몸을 거르기 셋으로, 빛 낱말의 softShadow 와 shadowCompare 가 거르기다)
		const characterShadowBit = toonShader.readMaterialKeywordBit("characterShadow");
		const shadowExtinctionBit = toonShader.readMaterialKeywordBit("shadowExtinction");
		const softShadowBit = toonShader.readSceneKeywordBit("softShadow");
		const shadowCompareBit = toonShader.readSceneKeywordBit("shadowCompare");
		for (const [name, drawMask, lightMask] of [
			["characterShadow", characterShadowBit, softShadowBit | shadowCompareBit],
			["shadowExtinction", shadowExtinctionBit, softShadowBit | shadowCompareBit],
			["characterShadowExtinction", characterShadowBit | shadowExtinctionBit, softShadowBit | shadowCompareBit],
			["characterShadowExtinctionHard", characterShadowBit | shadowExtinctionBit, shadowCompareBit],
			["characterShadowExtinctionPcss", characterShadowBit | shadowExtinctionBit, softShadowBit],
		]) {
			addSources("toon/drawon/" + name, ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | drawMask, lightFeatureAll | lightMask).slice(0, 1), TOON_SET_NAMES);
		}
		// 면과 알파. (뒷면의 노멀 뒤집기와 바탕 텍스처의 알파 읽지 않기, 모형 노멀을 읽는 다른 갈래와 같이 켠 것까지)
		const surfaceCoverageBit = toonShader.readMaterialKeywordBit("surfaceCoverage");
		addSources("toon/drawon/surfaceCoverage", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | surfaceCoverageBit, lightFeatureAll).slice(0, 1), TOON_SET_NAMES);
		addSources("toon/drawon/surfaceCoverageNormals", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | surfaceCoverageBit | toonShader.readMaterialKeywordBit("parallax"), lightFeatureAll | toonShader.readSceneKeywordBit("rimShade") | toonShader.readSceneKeywordBit("lightmapDiffuse")).slice(0, 1), TOON_SET_NAMES);
		// 텍스처 좌표의 움직임. (몸, 바깥선, 알파 시험 그림자 깊이, 알파 시험 선의 판이 같은 갈래를 켠다, 바깥선은 읽는 텍스처마다와 모두 켠 것, 바깥선 낱말 비트 32)
		const uvMotionBit = toonShader.readMaterialKeywordBit("uvMotion");
		addSources("toon/uvmotion", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll | uvMotionBit, lightFeatureAll, true), TOON_SET_NAMES);
		addSources("toon/uvmotiondissolve", ToonRenderer.readProgramSources(null, null, false, ColorSpace.linear, true, drawFeatureAll | 16384 | uvMotionBit | dissolveBit, lightFeatureAll, true), TOON_SET_NAMES);
		for (const [name, outlineMask] of [["width", 1], ["color", 2], ["basecolor", 4], ["all", outlineFeatureAll | 8]]) {
			addSources("toon/outlineon/uvmotion", ToonRenderer.readOutlineProgramSources(null, null, gamma, false, false, outlineMask | 32), [name]);
		}
		const { readDepthNormalsProgramSources } = await import("/src/graphics3d/screenoutline.js");
		addSources("screenoutline/uvmotion", [readDepthNormalsProgramSources(false, false, false, true, false, false, true), readDepthNormalsProgramSources(true, true, true, true, true, true, true)], ["alphatest", "all"]);
		// 림 들기. (림 갈래와 같이 켠 몸)
		addSources("toon/lighton/rimLift", ToonRenderer.readProgramSources(null, null, false, gamma, false, drawFeatureAll, lightFeatureAll | toonShader.readSceneKeywordBit("rimLift")).slice(0, 1), TOON_SET_NAMES);
		// 가짜 그림자. (그림자 깊이의 글에 밀기와 색을 넣은 것)
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(null, null, gamma), ["default"]);
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(null, null, ColorSpace.linear), ["linear"]);
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(null, null, gamma, false, false, true), ["alphatest"]);
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(null, null, gamma, false, false, false, true), ["dissolve"]);
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(null, null, ColorSpace.linear, true, true, true, true), ["all"]);
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(null, instanceLayout, gamma), ["instance"]);
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(material, null, gamma), ["material"]);
		// LitMaterial 의 알파 시험. (바탕색 텍스처가 없는 것과 있는 것, 텍스처는 글을 가르는 데만 쓴다)
		const cutMaterial = new LitMaterial({ baseColorTexture: {} });
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(new LitMaterial(), null, gamma, false, false, true), ["lit"]);
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(cutMaterial, null, gamma, false, false, true), ["littexture"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(null, null, gamma), ["default"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(null, null, ColorSpace.linear), ["linear"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(null, null, gamma, false, false, true), ["alphatest"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(null, null, gamma, false, false, false, true), ["dissolve"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(null, null, ColorSpace.linear, true, true, true, true), ["all"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(null, instanceLayout, gamma), ["instance"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(material, null, gamma), ["material"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(cutMaterial, null, gamma, false, false, true), ["littexture"]);
		// LitMaterial 의 알파 시험과 디졸브를 함께.
		addSources("toon/fakeshadow", ToonRenderer.readFakeShadowProgramSources(cutMaterial, null, gamma, false, false, true, true), ["litdissolve"]);
		addSources("toon/hairshadow", ToonRenderer.readHairShadowProgramSources(cutMaterial, null, gamma, false, false, true, true), ["litdissolve"]);
		// 셰이더를 든 재질의 메시 꼴. (Lit 은 빈 것, 모두 켠 것, 키워드 하나씩 켠 것과 칸마다, Unlit 은 빈 것과 모두 켠 것)
		const litShader = ShaderLibrary.find("vanilla/litMesh");
		const unlitShader = ShaderLibrary.find("vanilla/unlit");
		const addMeshSource = (name, shader, materialNameList, sceneNameList, request = {}) => {
			const resolvedRequest = Object.assign({ pass: "forward", colorSpace: gamma, materialKeywordMask: materialNameList !== null ? shader.readMaterialKeywordMask(materialNameList) : -1, sceneKeywordMask: sceneNameList !== null ? shader.readSceneKeywordMask(sceneNameList) : -1 }, request);
			const sources = shader.readProgramSources(resolvedRequest);
			table[name] = [sources.vertexShader, sources.fragmentShader];
		};
		addMeshSource("litmesh/none", litShader, [], []);
		addMeshSource("litmesh/all", litShader, null, null);
		for (const name of litShader.getMaterialKeywordList()) {
			addMeshSource("litmesh/materialon/" + name, litShader, [name], []);
		}
		for (const name of litShader.getSceneKeywordList()) {
			addMeshSource("litmesh/sceneon/" + name, litShader, [], name === "localShadow" ? ["pointLights", name] : (name.startsWith("reflectionProbeB") ? ["reflectionProbe", name] : (name.startsWith("lightmap") && name !== "lightmap" ? ["lightmap", name] : (name === "characterShadow" || name === "shadowExtinction" ? ["shadow", "softShadow", "shadowCompare", name] : [name]))));
		}
		addMeshSource("litmesh/environment/harmonics", litShader, [], [], { indirectMode: "sphericalHarmonics" });
		addMeshSource("litmesh/environment/harmonicsreflection", litShader, ["baseTexture"], ["environmentReflection"], { indirectMode: "sphericalHarmonics" });
		addMeshSource("litmesh/reflectionshare/fog", litShader, [], ["fog", "reflectionShare"]);
		addMeshSource("litmesh/reflectionshare/environmentreflection", litShader, ["baseTexture"], ["fog", "environmentReflection", "reflectionShare"], { indirectMode: "sphericalHarmonics" });
		addMeshSource("litmesh/reflectionshare/lightmap", litShader, [], ["lightmap", "reflectionShare"], { indirectMode: "lightmap" });
		addMeshSource("litmesh/probe/lightprobe", litShader, [], [], { indirectMode: "lightProbe" });
		addMeshSource("litmesh/probe/lightprobereflection", litShader, [], ["reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection"], { indirectMode: "lightProbe" });
		addMeshSource("litmesh/probe/environmentreflection", litShader, ["baseTexture"], ["environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection"], { indirectMode: "sphericalHarmonics" });
		addMeshSource("litmesh/lightmap/all", litShader, ["baseTexture"], ["environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "lightmap", "lightmapDirection", "lightmapBicubic"], { indirectMode: "directionalLightmap" });
		addMeshSource("litmesh/lightmap/environmentreflection", litShader, [], ["environmentReflection", "lightmap"], { indirectMode: "lightmap" });
		addMeshSource("litmesh/lightmap/reflectionprobe", litShader, [], ["reflectionProbe", "reflectionProbeBlending", "lightmap"], { indirectMode: "lightmap" });
		addMeshSource("litmesh/shadowregion/characterextinctionhard", litShader, [], ["shadow", "shadowCompare", "characterShadow", "shadowExtinction"]);
		addMeshSource("litmesh/shadowregion/characterextinctionpcss", litShader, [], ["shadow", "softShadow", "characterShadow", "shadowExtinction"]);
		addMeshSource("litmesh/pcss", litShader, ["baseTexture"], ["shadow", "softShadow"]);
		addMeshSource("litmesh/linear", litShader, ["baseTexture", "emissiveTexture"], [], { colorSpace: ColorSpace.linear });
		addMeshSource("litmesh/linearencoded", litShader, ["baseTexture", "emissiveTexture", "encodedColorTexture"], [], { colorSpace: ColorSpace.linear });
		addMeshSource("litmesh/vertexcolor", litShader, ["baseTexture", "vertexColor", "opaqueAlpha"], [], { colorSpace: ColorSpace.linear });
		addMeshSource("litmesh/dissolve", litShader, ["baseTexture", "vertexColor", "dissolve"], ["shadow", "softShadow", "shadowCompare", "characterShadow"], { isLodFaded: true, colorSpace: ColorSpace.linear });
		addMeshSource("litmesh/ambientocclusion", litShader, [], [], { isAmbientOcclusion: true });
		addMeshSource("litmesh/ambientocclusioncolor", litShader, [], ["ambientOcclusionColor"], { isAmbientOcclusion: true });
		addMeshSource("litmesh/ambientocclusioncolor/environmentreflection", litShader, ["baseTexture"], ["environmentReflection", "ambientOcclusionColor"], { indirectMode: "sphericalHarmonics", isAmbientOcclusion: true });
		addMeshSource("litmesh/morph", litShader, [], [], { isMorphed: true });
		addMeshSource("litmesh/lodfade", litShader, [], [], { isLodFaded: true });
		addMeshSource("litmesh/instance", litShader, [], [], { instanceLayout: instanceLayout });
		addMeshSource("litmesh/depth", litShader, [], [], { pass: "shadowCaster", instanceLayout: instanceLayout });
		addMeshSource("litmesh/depthalphatest", litShader, ["baseTexture", "opacityTexture"], [], { pass: "shadowCaster", isAlphaTested: true });
		addMeshSource("litmesh/depthalphatest/vertexcolor", litShader, ["baseTexture", "vertexColor"], [], { pass: "shadowCaster", isAlphaTested: true });
		addMeshSource("litmesh/depthdissolve", litShader, ["dissolve"], [], { pass: "shadowCaster", instanceLayout: instanceLayout });
		addMeshSource("litmesh/depthdissolve/alphatest", litShader, ["baseTexture", "dissolve"], [], { pass: "shadowCaster", isAlphaTested: true, isLodFaded: true });
		addMeshSource("litmesh/depthnormals", litShader, [], [], { pass: "depthNormals" });
		const litMaterial = new LitMaterial({
			name: "hashprobelit",
			uniformChunk: "uniform float probeShift;\n",
			surfaceChunk: "void applySurface(inout Surface surface) { surface.baseColor *= 0.5 + probeShift; }",
			lightChunk: "void applyLight(Surface surface, inout Lighting lighting) { lighting.indirect *= 2.0; }",
			vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.x += vertex.localPosition.y * 0.2; }",
		});
		addMeshSource("litmesh/material", litShader, [], [], { material: litMaterial });
		// 사람 피부. (메시 꼴은 부위마다의 몸과 텍스처를 다 준 피부, 스킨 모형 꼴은 부위마다)
		const skinMeshShader = ShaderLibrary.find("vanilla/skinMesh");
		const skinTextureList = ["baseTexture", "metallicRoughnessTexture", "normalMap", "occlusionTexture", "specularTexture", "skinDetail", "skinMicro", "skinWrinkle", "skinLayerNormal", "skinLayerColor"];
		addMeshSource("skinmesh/none", skinMeshShader, [], []);
		addMeshSource("skinmesh/all", skinMeshShader, null, null);
		for (const name of skinMeshShader.getMaterialKeywordList()) {
			addMeshSource("skinmesh/materialon/" + name, skinMeshShader, name === "skinFringe" ? ["skinHair", name] : [name], []);
		}
		for (const name of skinMeshShader.getSceneKeywordList()) {
			addMeshSource("skinmesh/sceneon/" + name, skinMeshShader, [], name === "localShadow" ? ["pointLights", name] : (name.startsWith("reflectionProbeB") ? ["reflectionProbe", name] : (name.startsWith("lightmap") && name !== "lightmap" ? ["lightmap", name] : (name === "characterShadow" || name === "shadowExtinction" ? ["shadow", "softShadow", "shadowCompare", name] : [name]))));
		}
		addMeshSource("skinmesh/hair", skinMeshShader, ["baseTexture", "alphaTest", "skinLayerNormal", "skinHair"], ["shadow", "softShadow", "shadowCompare", "pointLights"]);
		addMeshSource("skinmesh/environment/harmonicsreflection", skinMeshShader, skinTextureList, ["environmentReflection"], { indirectMode: "sphericalHarmonics" });
		addMeshSource("skinmesh/probe/lightprobereflection", skinMeshShader, [], ["reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection"], { indirectMode: "lightProbe" });
		addMeshSource("skinmesh/lightmap/environmentreflection", skinMeshShader, [], ["environmentReflection", "lightmap", "lightmapDirection"], { indirectMode: "directionalLightmap" });
		addMeshSource("skinmesh/pcss", skinMeshShader, ["baseTexture"], ["shadow", "softShadow"]);
		addMeshSource("skinmesh/linearencoded", skinMeshShader, ["baseTexture", "encodedColorTexture", "vertexColor", "opaqueAlpha"], [], { colorSpace: ColorSpace.linear });
		addMeshSource("skinmesh/dissolve", skinMeshShader, ["baseTexture", "skinHair", "dissolve"], ["shadow", "softShadow", "shadowCompare", "characterShadow"], { isLodFaded: true, isMorphed: true });
		addMeshSource("skinmesh/ambientocclusioncolor", skinMeshShader, [], ["ambientOcclusionColor"], { isAmbientOcclusion: true });
		addMeshSource("skinmesh/instance", skinMeshShader, [], [], { instanceLayout: instanceLayout });
		addMeshSource("skinmesh/depth", skinMeshShader, [], [], { pass: "shadowCaster", instanceLayout: instanceLayout });
		addMeshSource("skinmesh/depthalphatest", skinMeshShader, ["baseTexture", "opacityTexture"], [], { pass: "shadowCaster", isAlphaTested: true });
		addMeshSource("skinmesh/depthalphatest/hair", skinMeshShader, ["baseTexture", "skinHair", "skinLayerNormal"], [], { pass: "shadowCaster", isAlphaTested: true });
		addMeshSource("skinmesh/depthnormals", skinMeshShader, [], [], { pass: "depthNormals" });
		addMeshSource("skinmesh/subsurface", skinMeshShader, skinTextureList, ["shadow", "softShadow", "shadowCompare", "pointLights", "fillLight", "fog"], { pass: "subsurface" });
		addMeshSource("skinmesh/material", skinMeshShader, [], [], { material: litMaterial });
		const skinShader = ShaderLibrary.find("vanilla/skin");
		for (const name of skinShader.getMaterialKeywordList()) {
			addMeshSource("skin/" + name, skinShader, name === "skinFringe" ? ["skinHair", name] : [name], []);
		}
		// 옛 겉모습 Lit. (plain 은 SkinnedModelRenderer 가 꼴 없이 그릴 때의 갈래, 나머지는 그리기 줄과 꼴을 준 그리기의 갈래)
		const legacyLitShader = ShaderLibrary.find("vanilla/legacyLit");
		const compareShadow = ["shadow", "softShadow", "shadowCompare"];
		addMeshSource("legacylit/none", legacyLitShader, [], []);
		addMeshSource("legacylit/all", legacyLitShader, null, null);
		for (const [variantName, plainList] of [["scene", []], ["plain", ["plainDraw"]]]) {
			const options = plainList.length > 0 ? { isMorphed: true } : {};
			addMeshSource("legacylit/" + variantName + "/shadow", legacyLitShader, [], [...compareShadow, "fog", ...plainList], options);
			addMeshSource("legacylit/" + variantName + "/hard", legacyLitShader, [], ["shadow", "shadowCompare", "fog", ...plainList], options);
			addMeshSource("legacylit/" + variantName + "/pcss", legacyLitShader, [], ["shadow", "softShadow", "fog", ...plainList], options);
			addMeshSource("legacylit/" + variantName + "/lights", legacyLitShader, [], [...compareShadow, "pointLights", "localShadow", "fillLight", "fog", ...plainList], options);
			addMeshSource("legacylit/" + variantName + "/shadowregion", legacyLitShader, [], [...compareShadow, "characterShadow", "fog", ...plainList], options);
			addMeshSource("legacylit/" + variantName + "/shadowextinction", legacyLitShader, [], [...compareShadow, "characterShadow", "shadowExtinction", "fog", ...plainList], options);
			addMeshSource("legacylit/" + variantName + "/environment", legacyLitShader, [], [...compareShadow, "environmentReflection", "fog", ...plainList], { ...options, indirectMode: "sphericalHarmonics" });
			addMeshSource("legacylit/" + variantName + "/probe", legacyLitShader, [], [...compareShadow, "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "fog", ...plainList], { ...options, indirectMode: "lightProbe" });
			addMeshSource("legacylit/" + variantName + "/lightmap", legacyLitShader, [], [...compareShadow, "lightmap", "lightmapDirection", "lightmapBicubic", "fog", ...plainList], { ...options, indirectMode: "directionalLightmap" });
			addMeshSource("legacylit/" + variantName + "/linear", legacyLitShader, [], [...compareShadow, "fog", ...plainList], { ...options, colorSpace: ColorSpace.linear });
			addMeshSource("legacylit/" + variantName + "/depth", legacyLitShader, [], plainList, { ...options, pass: "shadowCaster" });
		}
		addMeshSource("legacylit/dissolve", legacyLitShader, ["dissolve"], [...compareShadow, "characterShadow", "fog"], { isLodFaded: true });
		addMeshSource("legacylit/ambientocclusion", legacyLitShader, [], ["fog"], { isAmbientOcclusion: true });
		addMeshSource("legacylit/ambientocclusioncolor", legacyLitShader, [], ["ambientOcclusionColor", "fog"], { isAmbientOcclusion: true });
		addMeshSource("legacylit/reflectionshare", legacyLitShader, [], ["fog", "reflectionShare"]);
		addMeshSource("legacylit/morph", legacyLitShader, [], [], { isMorphed: true });
		addMeshSource("legacylit/instance", legacyLitShader, [], [], { instanceLayout: instanceLayout });
		addMeshSource("legacylit/depthalphatest", legacyLitShader, ["dissolve"], [], { pass: "shadowCaster", isAlphaTested: true });
		addMeshSource("legacylit/material", legacyLitShader, [], [], { material: litMaterial });
		addMeshSource("unlit/none", unlitShader, [], []);
		addMeshSource("unlit/all", unlitShader, null, null);
		addMeshSource("unlit/linear", unlitShader, ["baseTexture"], [], { colorSpace: ColorSpace.linear });
		addMeshSource("unlit/vertexcolor", unlitShader, ["baseTexture", "vertexColor"], []);
		addMeshSource("unlit/dissolve", unlitShader, ["baseTexture", "alphaTest", "dissolve"], [], { isMorphed: true });
		// 화면 바깥선과 효과. (GL 없이 짓는 소스)
		addSources("screenoutline/gamma", ToonScreenOutline.readProgramSources(gamma, false));
		addSources("screenoutline/linear", ToonScreenOutline.readProgramSources(ColorSpace.linear, false));
		addSources("screenoutline/morph", ToonScreenOutline.readProgramSources(gamma, true).slice(9), ["9"]);
		addSources("screenoutline/dissolve", ToonScreenOutline.readDissolveProgramSources(false).concat(ToonScreenOutline.readDissolveProgramSources(true)), ["line", "morph"]);
		for (const [name, ...flagList] of [["doublesided", true, false], ["alphatest", false, true], ["alphatestmorph", false, true, true], ["alphatestdissolve", false, true, false, true], ["all", true, true, true, true]]) {
			addSources("screenoutline/surface", ToonScreenOutline.readSurfaceProgramSources(...flagList), [name]);
		}
		for (const [name, ...flagList] of [["plain", false], ["textured", true], ["texturedalphatest", true, false, true], ["plainall", false, true, true, true, true], ["texturedall", true, true, true, true, true]]) {
			addSources("screenoutline/material", ToonScreenOutline.readMaterialProgramSources(...flagList), [name]);
		}
		addSources("vfx", ToonVfx.readProgramSources());
		// 배경 하늘. (원본 꼴마다, 선형 색 공간은 절차 하늘만)
		const { SkyRenderer } = await import("/src/graphics3d/skyrenderer.js");
		for (const sourceKind of ["equirectangular", "cube", "filtered", "sky"]) {
			addSources("skyrenderer/gamma", [SkyRenderer.readProgramSources(sourceKind, gamma)], [sourceKind]);
		}
		addSources("skyrenderer/linear", [SkyRenderer.readProgramSources("sky", ColorSpace.linear)], ["sky"]);
		// GL 로 짓는 것. (단계마다 새로 링크한 짝, 해시 차례로 번호를 단다)
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		let linkedPairList = [];
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			let vertexSource = "";
			let fragmentSource = "";
			for (const shader of gl.getAttachedShaders(program)) {
				if (gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.VERTEX_SHADER) {
					vertexSource = gl.getShaderSource(shader);
				}
				else {
					fragmentSource = gl.getShaderSource(shader);
				}
			}
			linkedPairList.push([vertexSource, fragmentSource]);
			return originalLinkProgram(program);
		};
		const pairTable = {};
		const runStep = (stepName, callback) => {
			linkedPairList = [];
			callback();
			pairTable[stepName] = linkedPairList;
		};
		const viewport = [0, 0, 64, 48];
		const drawFrame = (postProcess) => {
			postProcess.begin([0.1, 0.1, 0.1]);
			postProcess.end(null, viewport);
		};
		// 셰이더를 준 스킨 모형 렌더러는 그 셰이더에 유니폼을 걸어 그린다. (주지 않은 것은 옛 겉모습의 메시 꼴로 그린다, 아래의 common 단계)
		const createLitSkinnedRenderer = () => new SkinnedModelRenderer(gl, null, null, ShaderLibrary.find("vanilla/lit"));
		runStep("skinnedmodelrenderer", () => createLitSkinnedRenderer());
		runStep("skinnedmodelrenderer/common", () => new SkinnedModelRenderer(gl));
		// 장면 빛에 채움 빛과 점광을 둔 스킨 모형 꼴의 변형. (그림자 거르기 셋, 점광 그림자는 아틀라스를 받을 때)
		runStep("skinnedmodelrenderer/lights", () => {
			const renderer = createLitSkinnedRenderer();
			const lightEnvironment = renderer.getLightEnvironment();
			lightEnvironment.setFillLight([0.4, -0.2, 0.7], [0.1, 0.12, 0.18]);
			lightEnvironment.setPointLights([{ position: [0, 1, 0], range: 4, castsShadow: true }]);
			linkedPairList = [];
			renderer.prewarm([ShadowFilter.hard, ShadowFilter.pcss16]);
			lightEnvironment.setFillLight([0, -1, 0], [0, 0, 0]);
			lightEnvironment.setShadowAtlas(new ShadowAtlas(gl, 256), 1);
			renderer.prewarm();
		});
		// 환경맵 짓기(정거 원통, 큐브 옮기기, 절차 하늘, GGX 거르기)와 환경을 받는 스킨 모형 꼴의 변형. (바탕빛과 반사, 바탕빛만, 반사만)
		const environmentMapList = [];
		runStep("environmentmap", () => {
			environmentMapList.push(vanilla.EnvironmentMap.createFromHdrImage(gl, new vanilla.HdrImage(2, 1, new Float32Array(8).fill(1)), { resolution: 16 }));
			environmentMapList.push(vanilla.EnvironmentMap.createFromSky(gl, new vanilla.ProceduralSky(), { resolution: 16 }));
			environmentMapList.forEach((environmentMap) => environmentMap.build());
		});
		runStep("skinnedmodelrenderer/environment", () => {
			const renderer = createLitSkinnedRenderer();
			const lightEnvironment = renderer.getLightEnvironment();
			lightEnvironment.setEnvironmentMap(environmentMapList[0]);
			linkedPairList = [];
			renderer.prewarm();
			lightEnvironment.setReflectionEnabled(false);
			renderer.prewarm();
			lightEnvironment.setReflectionEnabled(true);
			lightEnvironment.setIndirectMode("hemisphere");
			renderer.prewarm();
		});
		// 반사 프로브 거르기(팔면체 판)와 프로브를 비추는 스킨 모형 꼴의 변형. (환경과 섞기, 섞지 않는 하나, 라이트 프로브)
		const reflectionProbeGroup = new vanilla.ReflectionProbeGroup(gl, { resolution: 16 });
		runStep("reflectionprobegroup", () => {
			const probe = reflectionProbeGroup.addProbe({ position: [0, 0, 0], minimum: [-1, -1, -1], maximum: [1, 1, 1] });
			reflectionProbeGroup.setProbeFaces(probe, [0, 1, 2, 3, 4, 5].map(() => new Float32Array(4)), 1);
		});
		runStep("skinnedmodelrenderer/probe", () => {
			const renderer = createLitSkinnedRenderer();
			const lightEnvironment = renderer.getLightEnvironment();
			lightEnvironment.setEnvironmentMap(environmentMapList[0]);
			lightEnvironment.setReflectionProbes(reflectionProbeGroup);
			linkedPairList = [];
			renderer.prewarm();
			lightEnvironment.setReflectionProbeBlending(false);
			lightEnvironment.setReflectionProbeBoxProjection(false);
			renderer.prewarm();
			lightEnvironment.setReflectionProbes(null);
			lightEnvironment.setReflectionEnabled(false);
			lightEnvironment.setLightProbes(new vanilla.LightProbeGroup({ minimum: [0, 0, 0], maximum: [1, 1, 1], spacing: 1 }));
			renderer.prewarm();
		});
		// 라이트맵을 받는 스킨 모형 꼴의 변형. (색만, 방향과 쌍삼차까지)
		runStep("skinnedmodelrenderer/lightmap", () => {
			const renderer = createLitSkinnedRenderer();
			const lightEnvironment = renderer.getLightEnvironment();
			lightEnvironment.setLightmaps([vanilla.Lightmap.createFromPixels(gl, 1, 1, new Float32Array(4)), vanilla.Lightmap.createFromPixels(gl, 1, 1, new Float32Array(4), new Uint8Array([128, 128, 128, 255]))]);
			linkedPairList = [];
			renderer.setLightmap(0);
			renderer.prewarm();
			lightEnvironment.setLightmapBicubic(true);
			renderer.setLightmap(1);
			renderer.prewarm();
		});
		// 캐릭터 칸이 있는 해 그림자 판과 그림자 꿰뚫음의 변형. (거르기 셋마다 캐릭터 칸, 꿰뚫음, 둘 다, 스킨 모형 꼴과 사람 피부)
		for (const [stepName, createRenderer] of [["skinnedmodelrenderer/shadowregion", createLitSkinnedRenderer], ["humanskinrenderer/shadowregion", () => new HumanSkinRenderer(gl)]]) {
			runStep(stepName, () => {
				const renderer = createRenderer();
				const shadowMap = new vanilla.ShadowMap(gl, 64);
				shadowMap.setCharacterShadowEnabled(true);
				shadowMap.setCharacterResolution(64);
				linkedPairList = [];
				for (const shadowFilter of [ShadowFilter.pcf3x3, ShadowFilter.hard, ShadowFilter.pcss16]) {
					renderer.setShadowFilter(shadowFilter);
					renderer.setShadow(null);
					renderer.readDrawShaderProgram(true);
					renderer.setShadow(shadowMap);
					renderer.readDrawShaderProgram(false);
					renderer.readDrawShaderProgram(true);
				}
			});
		}
		runStep("humanskinrenderer", () => new HumanSkinRenderer(gl));
		runStep("bloomeffect", () => new BloomEffect(gl));
		runStep("multilevelbloomeffect", () => new MultiLevelBloomEffect(gl, 5, true));
		runStep("ambientocclusioneffect", () => new AmbientOcclusionEffect(gl));
		runStep("subsurfacescatteringeffect", () => new SubsurfaceScatteringEffect(gl));
		let postProcess = null;
		runStep("toonpostprocess/gamma", () => {
			postProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma });
			drawFrame(postProcess);
		});
		runStep("toonpostprocess/linear", () => drawFrame(new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.linear })));
		runStep("toonpostprocess/tonemapping", () => {
			for (const toneMapping of ["neutral", "hable", "reinhard", "linear"]) {
				postProcess.setToneMapping(toneMapping);
				drawFrame(postProcess);
			}
			postProcess.setToneMapping("aces");
		});
		runStep("toonpostprocess/colorlookup", () => {
			const data = new Float32Array(2 * 2 * 2 * 3).fill(1);
			postProcess.setColorLookup(postProcess.createColorLookupTexture({ size: 2, data: data }), 1);
			drawFrame(postProcess);
			postProcess.setColorLookup(null, 0);
		});
		runStep("toonpostprocess/fxaa", () => {
			postProcess.setFxaa(true, 0);
			drawFrame(postProcess);
			postProcess.setFxaa(false, 0);
		});
		runStep("toonpostprocess/glare", () => {
			postProcess.setGlare({ isEnabled: true });
			drawFrame(postProcess);
			postProcess.setGlare({ isEnabled: false });
		});
		runStep("toonpostprocess/afterpostprocess", () => {
			postProcess.addAfterPostProcessPass(() => {});
			drawFrame(postProcess);
		});
		// 알파를 나르는 합성, FXAA, 옮기기.
		runStep("toonpostprocess/alphaoutput", () => {
			postProcess.setAlphaOutput(true);
			postProcess.setFxaa(true, 0);
			drawFrame(postProcess);
			postProcess.setFxaa(false, 0);
			postProcess.addAfterPostProcessPass(() => {});
			drawFrame(postProcess);
			postProcess.setAlphaOutput(false);
		});
		runStep("toonpostprocess/bloomlevels", () => {
			postProcess.setBloomLevels(5, 1, 0.25);
			drawFrame(postProcess);
		});
		runStep("toonpostprocess/bloomresolution", () => {
			const scaledPostProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma });
			scaledPostProcess.setBloomResolutionScale(0.25);
			drawFrame(scaledPostProcess);
		});
		runStep("toonpostprocess/ambientocclusion", () => {
			const occlusionPostProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma, depthBits: 24 });
			occlusionPostProcess.setAmbientOcclusion(true);
			const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 3, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
			const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1, 1, 0.1, 20);
			occlusionPostProcess.begin([0, 0, 0]);
			const prepass = occlusionPostProcess.getAmbientOcclusionPrepass();
			if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
				prepass.endLineIds();
			}
			occlusionPostProcess.drawAmbientOcclusion(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			occlusionPostProcess.end(null, viewport);
		});
		runStep("toonpostprocess/capsuleocclusion", () => {
			const capsulePostProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma, depthBits: 24 });
			capsulePostProcess.setAmbientOcclusion(true);
			capsulePostProcess.setCapsuleOcclusion({ capsules: [{ start: [0, 0.2, 0], end: [0, 1, 0], radius: 0.3 }] });
			const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 3, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
			const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1, 1, 0.1, 20);
			capsulePostProcess.begin([0, 0, 0]);
			const prepass = capsulePostProcess.getAmbientOcclusionPrepass();
			if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
				prepass.endLineIds();
			}
			capsulePostProcess.drawAmbientOcclusion(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			capsulePostProcess.setAmbientOcclusion(false);
			capsulePostProcess.drawAmbientOcclusion(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			capsulePostProcess.end(null, viewport);
		});
		runStep("toonpostprocess/lightambientocclusion", () => {
			const lightPostProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma, depthBits: 24 });
			lightPostProcess.setAmbientOcclusion(true);
			lightPostProcess.setAmbientOcclusionMethod(vanilla.AmbientOcclusionMethod.light);
			const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 3, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
			const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1, 1, 0.1, 20);
			lightPostProcess.begin([0, 0, 0]);
			const prepass = lightPostProcess.getAmbientOcclusionPrepass();
			if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
				prepass.endLineIds();
			}
			lightPostProcess.drawAmbientOcclusion(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			lightPostProcess.setCapsuleOcclusion({ capsules: [{ start: [0, 0.2, 0], end: [0, 1, 0], radius: 0.3 }] });
			lightPostProcess.drawAmbientOcclusion(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			lightPostProcess.end(null, viewport);
		});
		runStep("toonpostprocess/depthrim", () => {
			const rimPostProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma, depthBits: 24 });
			rimPostProcess.setDepthRim({ isEnabled: true });
			const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 3, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
			const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1, 1, 0.1, 20);
			rimPostProcess.begin([0, 0, 0]);
			const prepass = rimPostProcess.getAmbientOcclusionPrepass();
			if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
				prepass.endLineIds();
			}
			rimPostProcess.drawDepthRim(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			rimPostProcess.end(null, viewport);
		});
		runStep("toonpostprocess/screenreflection", () => {
			const reflectionPostProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma, depthBits: 24 });
			reflectionPostProcess.setScreenReflection({ isEnabled: true });
			reflectionPostProcess.setScreenReflectionLineStrength(1, 1);
			const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 3, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
			const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1, 1, 0.1, 20);
			reflectionPostProcess.begin([0, 0, 0]);
			const prepass = reflectionPostProcess.getAmbientOcclusionPrepass();
			if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
				prepass.endLineIds();
			}
			reflectionPostProcess.drawScreenReflection(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			reflectionPostProcess.setScreenReflection({ isEnabled: true, resolutionScale: 1 });
			reflectionPostProcess.drawScreenReflection(prepass.getLineTarget(), viewMatrix, projectionMatrix);
			reflectionPostProcess.end(null, viewport);
		});
		runStep("toonpostprocess/texturedscreenreflection", () => {
			const texturedPostProcess = new ToonPostProcess(gl, 64, 48, { colorSpace: ColorSpace.gamma, depthBits: 24 });
			for (const isReduced of [true, false]) {
				texturedPostProcess.readScreenReflectionEffect().readPasses(isReduced, true);
			}
		});
		return { table, pairTable, glError: gl.getError() };
	});
}
finally {
	await browser.close();
	server.close();
}
checkEqual(pageErrorList.length, 0, "페이지 오류 없음 " + pageErrorList.join(" | "));
checkEqual(sourceTable.glError, 0, "GL 오류 없음");

// 이름마다 해시. (GL 단계는 단계 안에서 짝 해시 차례로 번호)
const programTable = {};
for (const [name, [vertexSource, fragmentSource]] of System.Object.entries(sourceTable.table)) {
	programTable[name] = readSha256(vertexSource) + " " + readSha256(fragmentSource);
}
for (const [stepName, pairList] of System.Object.entries(sourceTable.pairTable)) {
	check(pairList.length > 0, stepName + " 단계가 프로그램을 지었다");
	const pairTable = new System.Map(pairList.map((pair) => [readSha256(pair[0]) + " " + readSha256(pair[1]), pair]));
	const hashList = [...pairTable.keys()].sort();
	for (let index = 0; index < hashList.length; ++index) {
		programTable[stepName + "/" + index] = hashList[index];
		sourceTable.table[stepName + "/" + index] = pairTable.get(hashList[index]);
	}
}
if (dumpPath !== null) {
	fs.mkdirSync(dumpPath, { recursive: true });
	for (const [name, [vertexSource, fragmentSource]] of System.Object.entries(sourceTable.table)) {
		fs.writeFileSync(path.join(dumpPath, name.replaceAll("/", "_") + ".vert"), vertexSource);
		fs.writeFileSync(path.join(dumpPath, name.replaceAll("/", "_") + ".frag"), fragmentSource);
	}
	console.log("글을 씀: " + dumpPath);
}
// 조각 셰이더의 구조체. (아드레노는 highp 여도 16 비트 실수로 담는다. 자리와 깊이는 벡터나 행렬로 나른다, 새 구조체는 담는 값이 16 비트로 충분한지 보고 목록에 넣는다)
const structNameSet = new System.Set();
for (const [, fragmentSource] of System.Object.values(sourceTable.table)) {
	for (const [, structName] of fragmentSource.matchAll(/\bstruct\s+(\w+)/g)) {
		structNameSet.add(structName);
	}
}
// 표면의 자리, UV, 노멀, 보는 쪽은 짓는 글에서 구조체 밖에 있다. (src/graphics3d/surfacefield.js)
const exactFieldNameList = [];
for (const [name, [, fragmentSource]] of System.Object.entries(sourceTable.table)) {
	for (const [, structName, structBody] of fragmentSource.matchAll(/\bstruct\s+(Surface|ToonSurface|SkinSurface)\s*\{([^}]*)\}/g)) {
		if (/\b(normal|geometryNormal|localPosition|worldPosition|viewDirection|strandTangent|uv|uv1);/.test(structBody)) {
			exactFieldNameList.push(name + " " + structName);
		}
	}
}
checkEqual(exactFieldNameList.join(", "), "", "표면의 자리와 UV 와 노멀은 구조체에 담지 않음");
checkEqual([...structNameSet].filter((name) => !FRAGMENT_STRUCT_NAME_LIST.includes(name)).sort().join(", "), "", "조각 셰이더의 구조체는 목록에 있는 것뿐 (아드레노의 16 비트 구조체)");
const programCount = System.Object.keys(programTable).length;
console.log("프로그램 " + programCount + " 개 (서로 다른 짝 " + new System.Set(System.Object.values(programTable)).size + " 개)");
const tableText = writeTableText(programTable);
if (isWriting) {
	fs.mkdirSync(path.dirname(tablePath), { recursive: true });
	fs.writeFileSync(tablePath, tableText);
	console.log("표를 다시 씀: " + path.relative(repositoryPath, tablePath));
}
else {
	check(fs.existsSync(tablePath), "표가 있다 (--write 로 짓는다): " + tablePath);
	const savedTable = JSON.parse(fs.readFileSync(tablePath, "utf8")).programs;
	const differentNameList = [];
	for (const name of new System.Set([...System.Object.keys(savedTable), ...System.Object.keys(programTable)])) {
		if (savedTable[name] !== programTable[name]) {
			differentNameList.push(name + (savedTable[name] === undefined ? " (표에 없음)" : programTable[name] === undefined ? " (지금 짓지 않음)" : ""));
		}
	}
	checkEqual(differentNameList.join(", "), "", "셰이더 글이 표와 같다 (다른 이름: " + differentNameList.length + " 개)");
}
if (comparePath !== null) {
	const otherTable = JSON.parse(fs.readFileSync(comparePath, "utf8")).programs;
	const engineDifferentList = [];
	for (const name of new System.Set([...System.Object.keys(otherTable), ...System.Object.keys(programTable)])) {
		if (otherTable[name] !== programTable[name]) {
			engineDifferentList.push(name + (otherTable[name] === undefined ? " (러스트에 없음)" : programTable[name] === undefined ? " (원본에 없음)" : ""));
		}
	}
	console.log("두 엔진 해시가 다른 이름 " + engineDifferentList.length + " 개" + (engineDifferentList.length > 0 ? ":\n  " + engineDifferentList.join("\n  ") : ""));
}
finish("programsourcehashchrome");
