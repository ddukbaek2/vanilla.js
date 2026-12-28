//==============================================================================
// 정점 유니폼 칸 한도의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/uniformlimitchrome.test.mjs)
// - WebGL2 가 보장하는 최솟값은 MAX_VERTEX_UNIFORM_VECTORS 256, MAX_FRAGMENT_UNIFORM_VECTORS 224 칸이다. 데스크탑은 4096 이라 넘어도 돌지만 안드로이드(갤럭시 Z 폴드3)는 256 에서 링크에 실패한다.
// - 엔진이 짓는 프로그램마다 기본 블록 유니폼을 vec4 칸으로 세어(mat4 4 칸, 배열은 원소마다 한 칸 이상) 한도 안인지 본다.
//   조각 셰이더가 쓰는 샘플러 수도 WebGL2 최솟값 MAX_TEXTURE_IMAGE_UNITS 16 안인지 본다. (텍스처 유닛 번호가 아니라 한 프로그램이 쓰는 수)
//   몸 기능 비트(그리기 낱말과 빛 낱말)를 전부 켠 것과 하나씩 뺀 것, 하나씩만 켠 것, 인스턴스 꼴, 모서리 어둠, 모프 타깃(morph 비트, 세 정점 셰이더와 모프 선의 판), 바깥선, 그림자 깊이, 선의 판, 그림자 맵과 아틀라스, 스키닝 렌더러(뼈 96, 모프 96), 피부 렌더러, 효과를 모두 짓는다.
//   바깥선 갈래(굵기 텍스처, 색 텍스처, 바탕색 섞기, 디졸브, 꼭짓점 깊이 밀기)는 하나씩 켠 것과 모두 켠 것을 인스턴스 꼴, 모프 타깃과 짓는다.
//   디졸브 그림자 깊이와 알파 시험 디졸브 그림자 깊이는 인스턴스 꼴, 모프 타깃과, 디졸브 선의 판은 모프 타깃과 짓는다.
//   가짜 그림자는 알파 시험과 디졸브의 조합을 인스턴스 꼴, 모프 타깃과 LOD 교차 페이드와 짓는다.
//   정점 셰이더가 쓰는 샘플러 수도 WebGL2 최솟값 MAX_VERTEX_TEXTURE_IMAGE_UNITS 16 안인지 본다.
//   몸 조각 셰이더는 머티리얼 텍스처(유니폼 조각의 sampler, 8 개까지)까지 세어, 렌더러의 셈(readToonSolidSamplerCount)이 링크한 프로그램의 활성 샘플러 수와 같은지 보고
//   한도(TOON_MAXIMUM_SOLID_SAMPLERS 16)를 넘는 조합은 짓지 않는다. (렌더러도 짓지 않고 그 그리기를 건너뛴다)
//   셰이더를 든 재질의 메시 꼴("vanilla/litMesh", "vanilla/unlit", 꼴 없는 그리기인 것과 아닌 "vanilla/legacyLit")은 재질과 장면 키워드를 모두 켠 몸을 그림자 거르기 셋, 모프, 인스턴스 꼴, 모서리 어둠마다 짓고, "vanilla/lit" 을 준 스킨 모형 렌더러는 채움 빛, 점광, 점광 그림자를 더한 변형도 짓는다. 스킨 모형과 사람 피부의 캐릭터 그림자 칸과 그림자 꿰뚫음을 같이 켠 변형도 거르기 셋으로 짓는다.
//   사람 피부의 메시 꼴("vanilla/skinMesh")은 부위마다 읽는 텍스처를 다 준 몸을 그림자 거르기 셋, 모프, 인스턴스 꼴, 모서리 어둠, 프로브마다, 피부는 표면 아래 흐림 패스까지, 스킨 모형 꼴은 부위마다 짓는다. 표면 아래 흐림의 패스(setSubsurfaceScattering)도 짓는다.
//   툰 후처리 합성은 톤매핑 곡선(ToonToneMapping)마다 색 표를 건 것과 뺀 것을 모두 짓는다. 글레어(setGlare)의 뽑기, 줄, 얹기 패스도 짓는다.
//   모서리 어둠(setAmbientOcclusion)의 세 패스와 캡슐 가림(setCapsuleOcclusion)의 두 패스(GTAO 와 곱한 키우기, 캡슐만), 가벼운 방식의 세 패스와 캡슐을 곱한 키우기도 짓는다. 화면 공간 반사는 재질의 텍스처를 따르는 갈래까지 짓는다.
//   뼈 행렬 배열은 유니폼 블록(JointBlock)으로 넘겨 기본 블록에 들지 않는다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>uniformlimit</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
// 프로그램 수백 개를 한 번에 지어, 바쁜 기계에서는 퍼펫티어의 응답 한도 180 초를 넘는다.
const browser = await launchBrowser(puppeteer, { protocolTimeout: 900000, executablePath, headless: true });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false });
		const limits = { vertex: gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS), fragment: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) };
		// 링크한 프로그램마다 기본 블록 유니폼을 vec4 칸으로 센다. (유니폼 이름이 그 단계 소스에 나오면 그 단계의 것으로 본다)
		const programList = [];
		let expectedSolidSamplers = -1; // 지금 짓는 몸 프로그램에 렌더러가 센 샘플러 수. (-1 이면 몸이 아님)
		const sourceTable = new WeakMap();
		const attachTable = new WeakMap();
		const originalShaderSource = gl.shaderSource.bind(gl);
		gl.shaderSource = (shader, text) => {
			sourceTable.set(shader, text);
			originalShaderSource(shader, text);
		};
		const originalAttachShader = gl.attachShader.bind(gl);
		gl.attachShader = (program, shader) => {
			if (!attachTable.has(program)) {
				attachTable.set(program, []);
			}
			attachTable.get(program).push(shader);
			originalAttachShader(program, shader);
		};
		const readRows = (type, size) => {
			const matrixRows = { 0x8B5A: 2, 0x8B5B: 3, 0x8B5C: 4 };
			if (matrixRows[type] !== undefined) {
				return matrixRows[type] * size;
			}
			const scalarSize = { 0x1406: 0.25, 0x8B50: 0.5, 0x8B51: 1, 0x8B52: 1, 0x1404: 0.25, 0x8B53: 0.5, 0x8B54: 1, 0x8B55: 1, 0x1405: 0.25, 0x8B56: 0.25 };
			if (scalarSize[type] === undefined) {
				return 0; // 샘플러
			}
			return size > 1 ? size : scalarSize[type];
		};
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			originalLinkProgram(program);
			let vertexSource = "";
			let fragmentSource = "";
			for (const shader of attachTable.get(program) ?? []) {
				if (gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.VERTEX_SHADER) {
					vertexSource = sourceTable.get(shader) ?? "";
				}
				else {
					fragmentSource = sourceTable.get(shader) ?? "";
				}
			}
			const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
			const indexList = Array.from({ length: count }, (value, index) => index);
			const blockList = count > 0 ? gl.getActiveUniforms(program, indexList, gl.UNIFORM_BLOCK_INDEX) : [];
			let vertexRows = 0;
			let fragmentRows = 0;
			let fragmentSamplers = 0;
			let vertexSamplers = 0;
			let biggest = "";
			for (let index = 0; index < count; ++index) {
				if (blockList[index] !== -1) {
					continue;
				}
				const info = gl.getActiveUniform(program, index);
				const baseName = info.name.replace(/\[0\]$/, "");
				const rows = readRows(info.type, info.size);
				const pattern = new RegExp("\\b" + baseName + "\\b");
				if (pattern.test(vertexSource)) {
					vertexRows += rows;
					if (rows === 0) {
						vertexSamplers += info.size;
					}
					if (rows >= 24) {
						biggest += " " + baseName + ":" + rows;
					}
				}
				if (pattern.test(fragmentSource)) {
					fragmentRows += rows;
					if (rows === 0) {
						fragmentSamplers += info.size;
					}
				}
			}
			programList.push({ linked: gl.getProgramParameter(program, gl.LINK_STATUS), vertexRows: Math.ceil(vertexRows), fragmentRows: Math.ceil(fragmentRows), fragmentSamplers: fragmentSamplers, vertexSamplers: vertexSamplers, biggest: biggest, hasJointBlock: gl.getUniformBlockIndex(program, "JointBlock") !== gl.INVALID_INDEX, expectedSolidSamplers: expectedSolidSamplers, isToonComposite: fragmentSource.includes("uniform float vignetteStrength;"), isToonGlare: fragmentSource.includes("uniform vec3 thresholdSettings;") || fragmentSource.includes("uniform vec4 sampleWeights;") || fragmentSource.includes("uniform float glareStrength;") });
		};
		const engine = await import("/import.js");
		const { ToonRenderer, ToonMaterial, ToonInstanceLayout, ToonScreenOutline, ToonVfx, ToonPostProcess, ToonToneMapping, ShadowMap, ShadowAtlas, SkinnedModelRenderer, HumanSkinRenderer, AmbientOcclusionEffect, SubsurfaceScatteringEffect, BloomEffect, MultiLevelBloomEffect, composeToonProgramSources, readToonSolidSamplerCount, TOON_MAXIMUM_SOLID_SAMPLERS, TOON_MAXIMUM_MATERIAL_TEXTURES, ShaderProgram, ShaderLibrary, ShadowFilter } = engine;
		// 몸 기능 갈래 이름. (그리기 낱말 다음 빛 낱말, 엔진의 TOON_DRAW_FEATURE_LIST 와 TOON_LIGHT_FEATURE_LIST 차례)
		const drawFeatureNameList = ["baseTexture", "emissiveTexture", "decalTexture", "matcap", "angelRing", "shadow", "normalMap", "boxProjection", "maskTexture", "shadeColorTexture", "faceShadowTexture", "hairHighlight", "hairShiftTexture", "alphaTest", "shadeGrade", "maximumBrightness", "vertexShade", "sunOverride", "rampRowControl", "matcapTransform", "matcapNormalTexture", "hatching", "parallax", "emissionAnimation", "dissolve", "characterShadow", "shadowExtinction", "surfaceCoverage"];
		const lightFeatureNameList = ["rampTexture", "shadeStops", "rim", "shadeRim", "intensityLimit", "pointSpot", "pointDecay", "pointRange", "pointLights", "specular", "softShadow", "shadowCompare", "rampRows", "specularRamp", "rimShade", "backlight", "environmentDiffuse", "lightProbeDiffuse", "rimLift"];
		const featureNameList = drawFeatureNameList.concat(lightFeatureNameList);
		const instanceLayout = new ToonInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }, { name: "instanceLineId", size: 1 }]);
		const material = new ToonMaterial({ name: "probe", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor *= 0.8; }" });
		// 머티리얼 텍스처를 한도(TOON_MAXIMUM_MATERIAL_TEXTURES)까지 쓰는 머티리얼. (표면 조각이 모두 읽는다)
		const textureNameList = Array.from({ length: TOON_MAXIMUM_MATERIAL_TEXTURES }, (value, index) => "layerTexture" + index);
		const texturedMaterial = new ToonMaterial({
			name: "texturedProbe",
			uniformChunk: textureNameList.map((name) => "uniform sampler2D " + name + ";\n").join(""),
			surfaceChunk: "void applySurface(inout ToonSurface surface) { vec3 sum = vec3(0.0); " + textureNameList.map((name) => "sum += texture(" + name + ", surface.uv).rgb;").join(" ") + " surface.baseColor *= sum * 0.125; }",
		});
		const samplerCheck = { built: 0, skipped: 0, mismatch: [] };
		// 더하는 갈래(켤 때만 몸 글에 들어가는 것)는 지울 갈래에 없으면 켠다. (다른 갈래와 같은 뜻: 목록에 없는 갈래는 켠 것, rampRows 와 rampRowControl, 두 매트캡 갈래, 캐릭터 그림자 칸과 그림자 꿰뚫음은 기대는 갈래가 지워지면 엔진이 넣지 않는다)
		const addedFeatureNameList = ["shadeGrade", "maximumBrightness", "vertexShade", "sunOverride", "rampRowControl", "matcapTransform", "matcapNormalTexture", "hatching", "parallax", "emissionAnimation", "dissolve", "characterShadow", "shadowExtinction", "surfaceCoverage", "rampRows", "specularRamp", "rimShade", "backlight", "environmentDiffuse", "lightProbeDiffuse", "ambientOcclusionColor", "rimLift"];
		const buildSources = (sourceMaterial, layout, isAmbientOcclusion, disabledFeatures, isMorphed) => {
			const enabledFeatures = addedFeatureNameList.filter((name) => !disabledFeatures.includes(name));
			const sources = composeToonProgramSources(sourceMaterial, layout, isAmbientOcclusion, undefined, disabledFeatures, isMorphed, false, enabledFeatures);
			// 렌더러의 셈이 한도를 넘는 조합은 렌더러가 짓지 않으니 시험도 짓지 않는다. (머티리얼이 없거나 텍스처가 없으면 모든 조합이 한도 안이어야 한다)
			const solidSamplers = readToonSolidSamplerCount(sourceMaterial, isAmbientOcclusion, disabledFeatures, enabledFeatures);
			if (solidSamplers > TOON_MAXIMUM_SOLID_SAMPLERS) {
				samplerCheck.skipped += 1;
				if (sourceMaterial !== texturedMaterial) {
					samplerCheck.mismatch.push("over limit without material textures: " + disabledFeatures.join(","));
				}
			}
			else {
				expectedSolidSamplers = solidSamplers;
				new ShaderProgram(gl, sources.solidVertexShader, sources.solidFragmentShader, sources.attributeLocationTable);
				expectedSolidSamplers = -1;
				samplerCheck.built += 1;
			}
			if (disabledFeatures.length === 0) {
				new ShaderProgram(gl, sources.outlineVertexShader, sources.outlineFragmentShader, sources.attributeLocationTable);
				new ShaderProgram(gl, sources.depthVertexShader, sources.depthFragmentShader, sources.attributeLocationTable);
			}
		};
		// 몸 기능 비트: 전부 켠 것(두 낱말 모두), 하나씩 뺀 것, 전부 뺀 것. 재질과 인스턴스 꼴, 모서리 어둠, 모프 타깃(morph 비트, 켜면 세 정점 셰이더에 TOON_MORPH_GLSL)의 조합.
		const featureSetList = [[], featureNameList.slice()];
		for (const name of featureNameList) {
			featureSetList.push([name]);
		}
		for (const sourceMaterial of [null, material]) {
			for (const layout of [null, instanceLayout]) {
				for (const isAmbientOcclusion of [false, true]) {
					for (const disabledFeatures of featureSetList) {
						for (const isMorphed of [false, true]) {
							buildSources(sourceMaterial, layout, isAmbientOcclusion, disabledFeatures, isMorphed);
						}
					}
				}
			}
		}
		// 샘플러 셈: 하나씩만 켠 것까지, 머티리얼 텍스처 8 개를 쓰는 머티리얼과 없는 것. (인스턴스 꼴과 모프는 조각 샘플러를 바꾸지 않아 뺀다)
		const samplerFeatureSetList = featureSetList.concat(featureNameList.map((name) => featureNameList.filter((otherName) => otherName !== name)));
		for (const sourceMaterial of [null, texturedMaterial]) {
			for (const isAmbientOcclusion of [false, true]) {
				for (const disabledFeatures of samplerFeatureSetList) {
					buildSources(sourceMaterial, null, isAmbientOcclusion, disabledFeatures, false);
				}
			}
		}
		// 텍스처 좌표의 움직임: 마스크가 샘플러 하나라 다른 더하는 갈래를 모두 켠 몸(열여섯)에는 들지 않는다. 기본 갈래를 모두 켠 몸에 혼자 켠 것을 모서리 어둠, 인스턴스 꼴, 모프 타깃과 짓는다.
		for (const [layout, isAmbientOcclusion, isMorphed] of [[null, false, false], [instanceLayout, true, true]]) {
			const sources = composeToonProgramSources(material, layout, isAmbientOcclusion, undefined, [], isMorphed, false, ["uvMotion"]);
			expectedSolidSamplers = readToonSolidSamplerCount(material, isAmbientOcclusion, [], ["uvMotion"]);
			new ShaderProgram(gl, sources.solidVertexShader, sources.solidFragmentShader, sources.attributeLocationTable);
			expectedSolidSamplers = -1;
			samplerCheck.built += 1;
			const depthSources = composeToonProgramSources(null, layout, false, undefined, [], isMorphed, false, [], [], ["dissolve", "uvMotion"]);
			new ShaderProgram(gl, depthSources.depthAlphaTestVertexShader, depthSources.depthAlphaTestFragmentShader, depthSources.attributeLocationTable);
			for (const outlineFeatures of [["outlineWidthTexture"], ["outlineColorTexture"], ["outlineBaseColor"], ["outlineWidthTexture", "outlineColorTexture", "outlineBaseColor", "dissolve", "outlineVertexDepth"]]) {
				const outlineSources = composeToonProgramSources(null, layout, false, undefined, [], isMorphed, false, [], [...outlineFeatures, "uvMotion"]);
				new ShaderProgram(gl, outlineSources.outlineVertexShader, outlineSources.outlineFragmentShader, outlineSources.attributeLocationTable);
			}
		}
		// 바깥선 갈래: 하나씩 켠 것과, 모두 켠 것의 인스턴스 꼴과 모프 타깃 조합. (굵기 텍스처는 바깥선 정점 셰이더의 샘플러, 색 텍스처와 바탕색은 조각 셰이더의 샘플러)
		const outlineFeatureNameList = ["outlineWidthTexture", "outlineColorTexture", "outlineBaseColor", "dissolve", "outlineVertexDepth"];
		for (const name of outlineFeatureNameList) {
			const sources = composeToonProgramSources(null, null, false, undefined, [], false, false, [], [name]);
			new ShaderProgram(gl, sources.outlineVertexShader, sources.outlineFragmentShader, sources.attributeLocationTable);
		}
		for (const layout of [null, instanceLayout]) {
			for (const isMorphed of [false, true]) {
				const sources = composeToonProgramSources(null, layout, false, undefined, [], isMorphed, false, [], outlineFeatureNameList);
				new ShaderProgram(gl, sources.outlineVertexShader, sources.outlineFragmentShader, sources.attributeLocationTable);
			}
		}
		// 디졸브 그림자 깊이: 알파 시험이 아닌 것과 알파 시험의 인스턴스 꼴과 모프 타깃 조합. (컨트롤 텍스처가 조각 셰이더의 샘플러)
		for (const layout of [null, instanceLayout]) {
			for (const isMorphed of [false, true]) {
				const sources = composeToonProgramSources(null, layout, false, undefined, [], isMorphed, false, [], [], ["dissolve"]);
				new ShaderProgram(gl, sources.depthVertexShader, sources.depthFragmentShader, sources.attributeLocationTable);
				new ShaderProgram(gl, sources.depthAlphaTestVertexShader, sources.depthAlphaTestFragmentShader, sources.attributeLocationTable);
			}
		}
		// 가짜 그림자와 화면 공간 앞머리 그림자: 알파 시험과 디졸브의 조합에 인스턴스 꼴과 모프 타깃, LitMaterial 의 알파 시험(디졸브와 함께도). (알파 시험은 바탕 텍스처, 디졸브는 컨트롤 텍스처, 앞머리 그림자는 머리카락 깊이 판이 조각 셰이더의 샘플러)
		const cutMaterial = new engine.LitMaterial({ baseColorTexture: {}, opacityTexture: {} });
		for (const layout of [null, instanceLayout]) {
			for (const isMorphed of [false, true]) {
				for (const [isAlphaTested, isDissolved] of [[false, false], [true, false], [false, true], [true, true]]) {
					for (const sources of [ToonRenderer.readFakeShadowProgramSources(material, layout, undefined, isMorphed, isMorphed, isAlphaTested, isDissolved)[0], ToonRenderer.readHairShadowProgramSources(material, layout, undefined, isMorphed, isMorphed, isAlphaTested, isDissolved)[0]]) {
						new ShaderProgram(gl, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable);
					}
				}
				for (const isDissolved of [false, true]) {
					for (const sources of [ToonRenderer.readFakeShadowProgramSources(cutMaterial, layout, undefined, isMorphed, isMorphed, true, isDissolved)[0], ToonRenderer.readHairShadowProgramSources(cutMaterial, layout, undefined, isMorphed, isMorphed, true, isDissolved)[0]]) {
						new ShaderProgram(gl, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable);
					}
				}
			}
		}
		// 디졸브 선의 판: 기본과 모프 타깃.
		for (const isMorphed of [false, true]) {
			const sources = ToonScreenOutline.readDissolveProgramSources(isMorphed)[0];
			new ShaderProgram(gl, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable);
		}
		// 양면과 알파 시험 선의 판: 모프 타깃과 디졸브의 조합까지.
		for (let variantIndex = 4; variantIndex < 16; ++variantIndex) {
			const sources = ToonScreenOutline.readSurfaceProgramSources((variantIndex & 4) !== 0, (variantIndex & 8) !== 0, (variantIndex & 1) !== 0, (variantIndex & 2) !== 0)[0];
			new ShaderProgram(gl, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable);
		}
		// 재질 판도 적는 선의 판: 텍스처를 읽는 것과 읽지 않는 것, 다른 갈래를 모두 켠 것까지.
		for (const flagList of [[false], [true], [false, true, true, true, true], [true, true, true, true, true]]) {
			const sources = ToonScreenOutline.readMaterialProgramSources(...flagList)[0];
			new ShaderProgram(gl, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable);
		}
		const renderer = new ToonRenderer(gl); // 기본 프로그램 칸(몸, 바깥선, 깊이)
		const toonProgramCount = programList.length;
		// 모프 선의 판. (처음 모프 그리기 때 짓는 프로그램, 화면 바깥선의 drawMesh 에 모프 가중치를 주어 짓게 한다)
		const { MeshBuilder, createSphereGeometry, Matrix4 } = engine;
		const morphBuilder = new MeshBuilder();
		const morphSphere = createSphereGeometry(0.5, 8, 6);
		morphBuilder.addTriangles(morphSphere.positions, morphSphere.normals, morphSphere.indices, Matrix4.createIdentity(), [1, 1, 1], 0, false, null, null);
		morphBuilder.addMorphTargets(0, [{ name: "probe", positionDeltas: new Float32Array(morphSphere.positions.length).fill(0.1), normalDeltas: null }], Matrix4.createIdentity(), [1]);
		const morphMesh = renderer.createMesh(morphBuilder.readArrays());
		const morphScreenOutline = new ToonScreenOutline(gl);
		if (morphScreenOutline.beginLineIds(Matrix4.createIdentity(), Matrix4.createIdentity())) {
			morphScreenOutline.drawMesh(morphMesh, Matrix4.createIdentity(), 1);
			morphScreenOutline.endLineIds();
		}
		const objectList = [renderer, new ToonScreenOutline(gl), new ToonVfx(gl), new ShadowMap(gl, 256), new ShadowAtlas(gl, 256, 128), new SkinnedModelRenderer(gl), new HumanSkinRenderer(gl), new AmbientOcclusionEffect(gl), new SubsurfaceScatteringEffect(gl), new BloomEffect(gl), new MultiLevelBloomEffect(gl)];
		// 셰이더를 든 재질의 메시 꼴과 빛을 더한 스킨 모형.
		const meshProgramStart = programList.length;
		for (const [shaderName, excludedKeyword] of [["vanilla/litMesh", null], ["vanilla/unlit", null], ["vanilla/legacyLit", "plainDraw"], ["vanilla/legacyLit", null]]) {
			const shader = ShaderLibrary.find(shaderName);
			const materialKeywordMask = shader.readMaterialKeywordMask(shader.getMaterialKeywordList()); // 낱말에 적어야 켜지는 것까지 모두. (꼭짓점 색, 알파 무시, 선형으로 옮길 텍스처, 디졸브)
			for (const disabledKeyword of [null, "softShadow", "shadowCompare"]) {
				const sceneKeywordMask = shader.readSceneKeywordMask(shader.getSceneKeywordList().filter((keyword) => keyword !== disabledKeyword && keyword !== excludedKeyword));
				for (const request of [{}, { isMorphed: true }, { instanceLayout: instanceLayout }, { isMorphed: true, isLodFaded: true, isAmbientOcclusion: true }, { indirectMode: "lightProbe" }, { materialKeywordMask: materialKeywordMask, isMorphed: true, isLodFaded: true, isAmbientOcclusion: true, colorSpace: "linear" }]) {
					const sources = shader.readProgramSources(Object.assign({ pass: "forward", sceneKeywordMask: sceneKeywordMask, indirectMode: "sphericalHarmonics" }, request));
					objectList.push(new ShaderProgram(gl, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable));
				}
			}
		}
		const meshProgramCount = programList.length - meshProgramStart;
		const worstMeshSamplers = programList.slice(meshProgramStart).reduce((worst, program) => Math.max(worst, program.fragmentSamplers), 0);
		// 사람 피부의 메시 꼴과 스킨 모형 꼴. (부위마다, 메시 꼴의 장면 키워드는 렌더러가 한도 안으로 덜어 내는 만큼만)
		const skinProgramStart = programList.length;
		const skinMeshShader = ShaderLibrary.find("vanilla/skinMesh");
		const skinPartList = [
			["baseTexture", "metallicRoughnessTexture", "normalMap", "occlusionTexture", "specularTexture", "skinDetail", "skinMicro", "skinWrinkle", "skinLayerNormal", "skinLayerColor"],
			["baseTexture", "normalMap", "opacityTexture", "alphaTest", "dissolve", "vertexColor", "encodedColorTexture"],
			["skinEye", "baseTexture", "normalMap", "skinLayerNormal", "skinLayerColor"],
			["skinHair", "baseTexture", "alphaTest", "skinLayerNormal"],
			["skinHair", "skinFringe", "baseTexture", "skinLayerNormal"],
			["skinFacialHair", "baseTexture", "alphaTest", "skinLayerNormal"],
			["skinOcclusion", "baseTexture"],
			["skinFluid", "baseTexture"],
		];
		const skinSceneList = [["shadow", "pointLights", "localShadow", "fillLight", "fog", "characterShadow", "shadowExtinction", "environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "ambientOcclusionColor"], ["softShadow", "shadowCompare"], ["shadowCompare"], ["softShadow"]];
		for (const materialNameList of skinPartList) {
			for (const filterNameList of skinSceneList.slice(1)) {
				for (const request of [{ indirectMode: "sphericalHarmonics", isAmbientOcclusion: true }, { indirectMode: "lightProbe", isMorphed: true, isLodFaded: true }, { instanceLayout: instanceLayout, colorSpace: "linear" }, { pass: "subsurface", indirectMode: "lightProbe", isAmbientOcclusion: true, isMorphed: true }, { pass: "shadowCaster", isAlphaTested: true, isMorphed: true }]) {
					const sources = skinMeshShader.readProgramSources(Object.assign({ pass: "forward", materialKeywordMask: skinMeshShader.readMaterialKeywordMask(materialNameList), sceneKeywordMask: skinMeshShader.readSceneKeywordMask(skinSceneList[0].concat(filterNameList)) }, request));
					objectList.push(new ShaderProgram(gl, sources.vertexShader, sources.fragmentShader, sources.attributeLocationTable));
				}
			}
		}
		const skinRenderer = new HumanSkinRenderer(gl);
		for (const shadingMode of [engine.SKIN_SHADING_EYE, engine.SKIN_SHADING_HAIR, engine.SKIN_SHADING_FACIALHAIR, engine.SKIN_SHADING_OCCLUSION, engine.SKIN_SHADING_FLUID]) {
			skinRenderer.setMaterialShading(new engine.LitMaterial({}), shadingMode);
		}
		await skinRenderer.prewarm([ShadowFilter.hard, ShadowFilter.pcss16]).wait();
		objectList.push(skinRenderer);
		const skinProgramCount = programList.length - skinProgramStart;
		const worstSkinSamplers = programList.slice(skinProgramStart).reduce((worst, program) => Math.max(worst, program.fragmentSamplers), 0);
		const litSkinnedRenderer = new SkinnedModelRenderer(gl, null, null, ShaderLibrary.find("vanilla/lit"));
		litSkinnedRenderer.getLightEnvironment().setFillLight([0.4, -0.2, 0.7], [0.1, 0.12, 0.18]);
		litSkinnedRenderer.getLightEnvironment().setPointLights([{ position: [0, 1, 0], range: 4, castsShadow: true }]);
		litSkinnedRenderer.getLightEnvironment().setShadowAtlas(new ShadowAtlas(gl, 256, 64), 1);
		const litSkinnedStart = programList.length;
		await litSkinnedRenderer.prewarm([ShadowFilter.hard, ShadowFilter.pcss16]).wait();
		const litSkinnedProgramCount = programList.length - litSkinnedStart;
		objectList.push(litSkinnedRenderer);
		// 캐릭터 칸이 있는 해 그림자 판과 그림자 꿰뚫음을 같이 받는 변형. (거르기 셋, 스킨 모형은 채움 빛과 점광과 점광 그림자까지, 사람 피부는 그대로)
		const regionShadowMap = new ShadowMap(gl, 64);
		regionShadowMap.setCharacterShadowEnabled(true);
		regionShadowMap.setCharacterResolution(64);
		const regionSkinRenderer = new HumanSkinRenderer(gl);
		const regionSkinnedStart = programList.length;
		for (const regionRenderer of [litSkinnedRenderer, regionSkinRenderer]) {
			regionRenderer.setShadow(regionShadowMap);
			for (const shadowFilter of [ShadowFilter.hard, ShadowFilter.pcf3x3, ShadowFilter.pcss16]) {
				regionRenderer.setShadowFilter(shadowFilter);
				regionRenderer.readDrawShaderProgram(true);
			}
		}
		const regionSkinnedProgramCount = programList.length - regionSkinnedStart;
		objectList.push(regionSkinRenderer, regionShadowMap);
		// 툰 후처리 합성 갈래. (곡선마다 색 표를 건 것과 뺀 것, 합성은 처음 쓸 때 지어 한 프레임씩 그린다)
		const postProcess = new ToonPostProcess(gl, 16, 16);
		const colorLookupTexture = postProcess.createColorLookupTexture({ size: 2, data: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1] });
		for (const toneMapping of Object.values(ToonToneMapping)) {
			for (const texture of [null, colorLookupTexture]) {
				postProcess.setToneMapping(toneMapping);
				postProcess.setColorLookup(texture);
				postProcess.begin([0, 0, 0]);
				postProcess.end(null, [0, 0, 16, 16]);
			}
		}
		// 글레어 패스. (켠 프레임에 처음 짓는다)
		postProcess.setToneMapping(ToonToneMapping.aces);
		postProcess.setColorLookup(null);
		postProcess.setGlare({ isEnabled: true, streakCount: 8, passCount: 4 });
		postProcess.begin([0, 0, 0]);
		postProcess.end(null, [0, 0, 16, 16]);
		// 모서리 어둠 셋과 캡슐 가림 둘. (GTAO 와 캡슐을 곱한 키우기, 캡슐만, 미리 짓기로 짓는다)
		postProcess.setAmbientOcclusion(true);
		postProcess.setCapsuleOcclusion({ capsules: [{ start: [0, 0, 0], end: [0, 1, 0], radius: 0.3 }] });
		for (const method of Object.values(engine.AmbientOcclusionMethod)) {
			postProcess.setAmbientOcclusionMethod(method);
			await postProcess.prewarm().wait();
		}
		postProcess.setAmbientOcclusion(false);
		await postProcess.prewarm().wait();
		// 깊이 림. (판의 노멀과 깊이, 선 번호마다의 세기 표)
		postProcess.setDepthRim({ isEnabled: true });
		await postProcess.prewarm().wait();
		// 화면 공간 반사. (줄인 판의 광선 걷기와 되찾기, 온 해상도의 광선 걷기, 섞기, 판의 노멀과 깊이, 반사 표, 씬과 흐린 씬)
		postProcess.setScreenReflection({ isEnabled: true });
		await postProcess.prewarm({ isScreenReflectionTextured: true }).wait();
		postProcess.setScreenReflection({ isEnabled: true, resolutionScale: 1 });
		await postProcess.prewarm({ isScreenReflectionTextured: true }).wait();
		// 표면 아래 흐림. (흐리기와 더하기)
		postProcess.setSubsurfaceScattering({ isEnabled: true });
		await postProcess.prewarm().wait();
		objectList.push(postProcess);
		const error = gl.getError();
		return { limits: limits, programList: programList, toonProgramCount: toonProgramCount, objectCount: objectList.length, samplerCheck: samplerCheck, meshProgramCount: meshProgramCount, worstMeshSamplers: worstMeshSamplers, skinProgramCount: skinProgramCount, worstSkinSamplers: worstSkinSamplers, litSkinnedProgramCount: litSkinnedProgramCount, regionSkinnedProgramCount: regionSkinnedProgramCount, error: error };
	});
}
finally {
	await browser.close();
	server.close();
}
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
check(result.programList.length > 150, "센 프로그램 수 (" + result.programList.length + ")");
check(result.toonProgramCount > 100, "툰 몸 기능 변형을 센 수 (" + result.toonProgramCount + ")");
let jointProgramCount = 0;
let worstVertex = 0;
let worstFragment = 0;
let worstSamplers = 0;
for (const program of result.programList) {
	check(program.linked, "링크됨");
	worstVertex = Math.max(worstVertex, program.vertexRows);
	worstFragment = Math.max(worstFragment, program.fragmentRows);
	jointProgramCount += program.hasJointBlock ? 1 : 0;
	check(program.vertexRows <= 256, "정점 유니폼 " + program.vertexRows + " 칸이 WebGL2 최솟값 256 칸 안" + program.biggest);
	check(program.fragmentRows <= 224, "조각 유니폼 " + program.fragmentRows + " 칸이 WebGL2 최솟값 224 칸 안");
	worstSamplers = Math.max(worstSamplers, program.fragmentSamplers);
	check(program.fragmentSamplers <= 16, "조각 셰이더가 쓰는 샘플러 " + program.fragmentSamplers + " 개가 WebGL2 최솟값 MAX_TEXTURE_IMAGE_UNITS 16 안");
}
let solidSamplerCheckCount = 0;
let worstSolidSamplers = 0;
for (const program of result.programList) {
	if (program.expectedSolidSamplers >= 0) {
		solidSamplerCheckCount += 1;
		worstSolidSamplers = Math.max(worstSolidSamplers, program.fragmentSamplers);
		check(program.fragmentSamplers === program.expectedSolidSamplers, "몸 조각 샘플러 셈(readToonSolidSamplerCount " + program.expectedSolidSamplers + ")이 링크한 프로그램의 활성 샘플러 " + program.fragmentSamplers + " 개와 같음");
	}
}
check(result.samplerCheck.mismatch.length === 0, "머티리얼 텍스처가 없으면 모든 조합이 한도 안 (" + result.samplerCheck.mismatch.join("; ") + ")");
check(result.samplerCheck.skipped > 0 && solidSamplerCheckCount === result.samplerCheck.built, "머티리얼 텍스처 8 개를 쓰면 한도를 넘는 조합이 있고 짓지 않음 (지음 " + result.samplerCheck.built + ", 넘어 안 지음 " + result.samplerCheck.skipped + ")");
check(jointProgramCount >= 40, "뼈 행렬 블록(JointBlock)을 쓰는 프로그램 수 (" + jointProgramCount + ")");
check(result.meshProgramCount === 72, "셰이더를 든 재질의 메시 꼴 프로그램 72 개 (" + result.meshProgramCount + ")");
check(result.worstMeshSamplers === 16, "모두 켠 메시 꼴 Lit 의 조각 샘플러 16 개 (텍스처 8, 디졸브 마스크, 해 그림자, 점광 그림자, 모서리 어둠, 환경 반사, 반사 프로브, 라이트맵 둘, " + result.worstMeshSamplers + ")");
check(result.skinProgramCount === 147, "사람 피부의 메시 꼴 120 개와 스킨 모형 꼴 27 개 (생성 때 넷, 그림자 거르기 셋 x 부위와 옅은 가장자리 여덟에서 생성 때 지은 기본 하나를 뺀 스물셋, " + result.skinProgramCount + ")");
check(result.worstSkinSamplers <= 16 && result.worstSkinSamplers >= 15, "텍스처를 다 준 피부의 조각 샘플러가 한도 안 (" + result.worstSkinSamplers + ")");
check(result.litSkinnedProgramCount === 3, "빛을 더한 스킨 모형 변형 3 개 (그림자 거르기 셋, " + result.litSkinnedProgramCount + ")");
check(result.regionSkinnedProgramCount === 6, "캐릭터 칸과 그림자 꿰뚫음을 받는 스킨 모형과 사람 피부 변형 6 개 (" + result.regionSkinnedProgramCount + ")");
let worstVertexSamplers = 0;
let morphProgramCount = 0;
for (const program of result.programList) {
	worstVertexSamplers = Math.max(worstVertexSamplers, program.vertexSamplers);
	morphProgramCount += program.vertexSamplers > 0 ? 1 : 0;
	check(program.vertexSamplers <= 16, "정점 셰이더가 쓰는 샘플러 " + program.vertexSamplers + " 개가 WebGL2 최솟값 MAX_VERTEX_TEXTURE_IMAGE_UNITS 16 안");
}
check(morphProgramCount >= 160, "모프 타깃 텍스처를 읽는 프로그램 수 (" + morphProgramCount + ")");
const compositeProgramList = result.programList.filter((program) => program.isToonComposite);
const worstCompositeSamplers = compositeProgramList.reduce((worst, program) => Math.max(worst, program.fragmentSamplers), 0);
check(compositeProgramList.length === 10, "툰 후처리 합성 갈래 10 개 (곡선 5 x 색 표 둘, " + compositeProgramList.length + ")");
check(worstCompositeSamplers === 4, "색 표를 건 합성의 조각 샘플러 4 개 (씬, 블룸, 깊이, 색 표, " + worstCompositeSamplers + ")");
const glareProgramList = result.programList.filter((program) => program.isToonGlare);
check(glareProgramList.length === 3, "툰 후처리 글레어 패스 3 개 (뽑기, 줄, 얹기, " + glareProgramList.length + ")");
check(glareProgramList.every((program) => program.fragmentSamplers === 1), "글레어 패스마다 조각 샘플러 1 개");
console.log("유니폼 칸 한도 크롬 시험 통과 (프로그램 " + result.programList.length + " 개, 정점 최대 " + worstVertex + " 칸, 조각 최대 " + worstFragment + " 칸, 조각 샘플러 최대 " + worstSamplers + " 개, 몸 샘플러 셈 " + solidSamplerCheckCount + " 개 같음(최대 " + worstSolidSamplers + " 개, 한도 넘어 안 지음 " + result.samplerCheck.skipped + " 개), 정점 샘플러 최대 " + worstVertexSamplers + " 개, 모프 프로그램 " + morphProgramCount + " 개, 합성 갈래 " + compositeProgramList.length + " 개, 글레어 패스 " + glareProgramList.length + " 개, " + checkCount + " 개 확인)");
