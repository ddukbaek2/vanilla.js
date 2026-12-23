//==============================================================================
// 렌더 타깃을 2D 그림으로 쓰기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/rendertargetimagechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 64 x 64 캔버스에 Graphic 을 바로 짓고 그린다. 러스트 판 시험(src/graphics3d/rendertargetimagetests.rs)과 같은 장면, 같은 기준이다.
// - 색 칸 넷(왼쪽 위 빨강, 오른쪽 위 초록, 왼쪽 아래 반투명 파랑, 오른쪽 아래 투명)을 32 x 16 타깃에 그려, 같은 픽셀의 보통 그림과 나란히 견준다.
//   그대로, 전역 알파와 틴트, 섞기 셋, 둥근 자르기, 조각, 나인 슬라이스, 보통 그림과 섞은 묶음, 타일맵, 파티클은 화소가 모두 같고, 늘려 그린 것은 1 안에서 같다.
// - 스프라이트(기하 캐시)는 타깃에 다시 그리면 새 내용, 같은 크기로 다시 지으면 새 텍스처, 지우면 아무것도 그리지 않는다. 그리는 사이에 타깃을 다시 그리면 앞 것은 앞 내용이다.
// - 멀티샘플을 푼 흰 세모를 흰 바탕에 얹으면 가장자리에 검은 테가 없다.
// - 색 0 ~ 255 와 알파 0 ~ 255 의 모든 짝을 구운 그림이 텍스처에 올린 뒤에도 바이트까지 같다. (알파보다 밝은 색은 알파를 올린다) 실수 색 타깃은 0 ~ 1 로 잘라 읽는다.
// - 투명도 층 안에서 타깃 크기를 바꾸고 그려도 층이 화면으로 새지 않는다.
// - ToonView3D: 따르지 않으면 부모 투명도와 상관없이 화소가 같다. 따르면 알파 1 에서 화소가 같고, 알파 0.5 에서 바탕과 반씩 섞이며(소수 자리에 놓아도 윤곽이 같은 자리), 틴트가 걸린다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>rendertargetimage</title><body></body>");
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

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 를 모아 돌려준다)
//==============================================================================
async function runPageTest() {
	const { Graphic, RenderTarget, RenderTargetImage, Rect, Vector2, Vector3, Color, Matrix4, Pivot, WorldNode, Sprite, ShadowImage, ParticleSystem, ParticleRenderShape, ToonView3D, ToonDrawQueue, MeshBuilder, createSphereGeometry } = await import("/import.js");
	const Experimental = await import("/src/experimental/experimental.js");
	const SIZE = 64;
	const BACKGROUND = "#406080";
	const resultList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const canvas = document.createElement("canvas");
	canvas.width = SIZE;
	canvas.height = SIZE;
	const graphic = new Graphic(canvas, true, false);
	const gl = graphic.getWebGL2RenderingContext();

	// 바탕을 칠한 새 프레임에 그리고 화소를 읽는다. (위 줄부터 RGBA)
	const drawFrame = (drawCallback, background = BACKGROUND) => {
		graphic.applySettings(null);
		graphic.setFillColor(background);
		graphic.drawRect(Rect.create(0, 0, SIZE, SIZE));
		drawCallback();
		graphic.flushBatch();
		return graphic.readFramebufferPixels().pixels;
	};
	const readPixel = (pixels, x, y) => Array.from(pixels.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3));
	const readMaximumDifference = (first, second) => {
		let maximumDifference = 0;
		for (let index = 0; index < first.length; ++index) {
			maximumDifference = Math.max(maximumDifference, Math.abs(first[index] - second[index]));
		}
		return maximumDifference;
	};
	const isNear = (first, second, tolerance) => first.every((value, index) => Math.abs(value - second[index]) <= tolerance);

	// 색 칸 넷. (사각형은 왼쪽 위 원점, 색은 미리 곱한 알파 바이트)
	const clearCell = (targetHeight, x, y, width, height, color) => {
		gl.enable(gl.SCISSOR_TEST);
		gl.scissor(x, targetHeight - y - height, width, height);
		gl.clearColor(color[0] / 255, color[1] / 255, color[2] / 255, color[3] / 255);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.disable(gl.SCISSOR_TEST);
	};
	const CELL_LIST = [[0, 0, 16, 8, [255, 0, 0, 255]], [16, 0, 16, 8, [0, 255, 0, 255]], [0, 8, 16, 8, [0, 0, 128, 128]]];
	const drawCells = () => {
		for (const [x, y, width, height, color] of CELL_LIST) {
			clearCell(16, x, y, width, height, color);
		}
	};
	const target = new RenderTarget(gl, 32, 16, true);
	graphic.applySettings(null);
	target.render(graphic, drawCells);
	const targetImage = target.getColorImage();
	check(targetImage instanceof RenderTargetImage && targetImage === target.getColorImage() && targetImage.width === 32 && targetImage.height === 16, "살아 있는 그림은 늘 같은 객체이고 타깃 크기다");
	check(target.getColorImage(1) === null, "어태치먼트 밖은 null");

	// 같은 픽셀의 보통 그림.
	const plainImage = document.createElement("canvas");
	plainImage.width = 32;
	plainImage.height = 16;
	const plainContext = plainImage.getContext("2d");
	plainContext.fillStyle = "#ff0000";
	plainContext.fillRect(0, 0, 16, 8);
	plainContext.fillStyle = "#00ff00";
	plainContext.fillRect(16, 0, 16, 8);
	const bluePixels = new ImageData(16, 8);
	for (let offset = 0; offset < bluePixels.data.length; offset += 4) {
		bluePixels.data.set([0, 0, 255, 128], offset);
	}
	plainContext.putImageData(bluePixels, 0, 8);

	// 1. 그림 방향과 색.
	const clearPixels = drawFrame(() => {});
	const position = Vector2.create(8, 8);
	const size = Vector2.create(32, 16);
	const basePixels = drawFrame(() => graphic.drawImage(targetImage, position, size));
	check(readPixel(basePixels, 10, 10).join() === "255,0,0" && readPixel(basePixels, 30, 10).join() === "0,255,0", "위 줄이 위에 그려진다 " + readPixel(basePixels, 10, 10) + " " + readPixel(basePixels, 30, 10));
	check(isNear(readPixel(basePixels, 10, 20), [32, 48, 192], 1), "반투명 칸은 바탕과 섞인다 " + readPixel(basePixels, 10, 20));
	check(readPixel(basePixels, 30, 20).join() === "64,96,128", "투명 칸은 바탕이 비친다 " + readPixel(basePixels, 30, 20));

	// 2. 보통 그림과 같은 길. (같은 그리기를 두 그림으로)
	const sceneTable = {
		"그대로": (image) => graphic.drawImage(image, position, size),
		"전역 알파와 틴트": (image) => {
			graphic.setGlobalAlpha(0.6);
			graphic.setImageTintColor(new Color(1, 1, 0, 0.5));
			graphic.drawImage(image, position, size);
			graphic.setImageTintColor(null);
			graphic.setGlobalAlpha(1);
		},
		"섞기 lighter": (image) => {
			graphic.setBlendMode("lighter");
			graphic.drawImage(image, position, size);
			graphic.setBlendMode("source-over");
		},
		"섞기 multiply": (image) => {
			graphic.setBlendMode("multiply");
			graphic.drawImage(image, position, size);
			graphic.setBlendMode("source-over");
		},
		"섞기 overlay": (image) => {
			graphic.setBlendMode("overlay");
			graphic.drawImage(image, position, size);
			graphic.setBlendMode("source-over");
		},
		"둥근 자르기": (image) => {
			graphic.beginClipRect(Rect.create(10, 6, 24, 16), 6);
			graphic.drawImage(image, position, size);
			graphic.endClipRect();
		},
		"조각": (image) => graphic.drawImageWithImageRect(image, position, Vector2.create(16, 8), Rect.create(8, 4, 16, 8)),
		"나인 슬라이스": (image) => graphic.drawImageWithNineSlice(image, position, Vector2.create(48, 40), Rect.create(4, 4, 4, 4)),
		"묶음에 섞임": (image) => {
			graphic.drawImage(plainImage, Vector2.create(0, 0), size);
			graphic.drawImage(image, Vector2.create(4, 4), size);
			graphic.drawImage(plainImage, Vector2.create(8, 8), size);
			graphic.drawImage(image, Vector2.create(12, 12), size);
		},
		"타일맵": (image) => {
			const mapNode = new WorldNode();
			mapNode.setPivot(Pivot.topLeft);
			mapNode.setLocalPosition(position);
			mapNode.setContentSize(size);
			const tilemap = mapNode.addComponent(Experimental.Tilemap);
			tilemap.setTileSize(8, 8);
			tilemap.addTileset(Experimental.Tileset.createGrid(image, 8, 8));
			const layer = tilemap.createLayer("ground");
			for (let tileIndex = 0; tileIndex < 8; ++tileIndex) {
				layer.setTile(tileIndex % 4, Math.floor(tileIndex / 4), tileIndex + 1);
			}
			graphic.drawNode(mapNode);
		},
		"파티클": (image) => {
			const particleNode = new WorldNode();
			particleNode.setPivot(Pivot.topLeft);
			particleNode.setLocalPosition(Vector2.create(24, 20));
			const particleSystem = particleNode.addComponent(ParticleSystem);
			particleSystem.setRandomSeed(7);
			particleSystem.setWorldSpace(false);
			particleSystem.setShapeRadius(0);
			particleSystem.setStartSpeed(0);
			particleSystem.setStartSize(24);
			particleSystem.setStartLifetime(1);
			particleSystem.setRenderShape(ParticleRenderShape.image);
			particleSystem.setImage(image);
			particleSystem.emit(1);
			graphic.drawNode(particleNode);
		},
	};
	for (const [sceneName, drawScene] of Object.entries(sceneTable)) {
		const plainPixels = drawFrame(() => drawScene(plainImage));
		const targetPixels = drawFrame(() => drawScene(targetImage));
		const maximumDifference = readMaximumDifference(plainPixels, targetPixels);
		check(maximumDifference === 0 && readMaximumDifference(targetPixels, clearPixels) > 0, sceneName + ": 보통 그림과 화소가 같다 (가장 큰 차이 " + maximumDifference + ")");
	}
	const drawScaled = (image) => graphic.drawImage(image, Vector2.create(3, 5), Vector2.create(55, 48)); // 확대한 화소의 가운데가 그림 화소의 경계에 놓이지 않는 크기
	const scaledDifference = readMaximumDifference(drawFrame(() => drawScaled(plainImage)), drawFrame(() => drawScaled(targetImage)));
	check(scaledDifference <= 1, "늘려 그리기: 보통 그림과 1 안에서 같다 (가장 큰 차이 " + scaledDifference + ")");
	graphic.setImageSmoothingEnabled(false);
	const pointDifference = readMaximumDifference(drawFrame(() => drawScaled(plainImage)), drawFrame(() => drawScaled(targetImage)));
	graphic.setImageSmoothingEnabled(true);
	check(pointDifference === 0, "스무딩을 끄고 늘려 그리기: 보통 그림과 같다 (가장 큰 차이 " + pointDifference + ")");

	// 3. 스프라이트와 기하 캐시, 수명과 크기.
	const spriteNode = new WorldNode();
	spriteNode.setPivot(Pivot.topLeft);
	spriteNode.setLocalPosition(position);
	spriteNode.setContentSize(size);
	const sprite = spriteNode.addComponent(Sprite);
	sprite.setImage(targetImage);
	const fillTarget = (color) => target.render(graphic, () => {
		gl.clearColor(color[0] / 255, color[1] / 255, color[2] / 255, 1);
		gl.clear(gl.COLOR_BUFFER_BIT);
	});
	drawFrame(() => graphic.drawNode(spriteNode));
	const cachedPixels = drawFrame(() => graphic.drawNode(spriteNode));
	check(readMaximumDifference(cachedPixels, basePixels) === 0, "스프라이트도 같은 화소");
	graphic.applySettings(null);
	fillTarget([200, 100, 50]);
	check(readPixel(drawFrame(() => graphic.drawNode(spriteNode)), 30, 20).join() === "200,100,50", "타깃에 다시 그리면 스프라이트도 새 내용");
	const orderPixels = drawFrame(() => {
		graphic.drawNode(spriteNode);
		fillTarget([10, 20, 30]);
		graphic.drawImage(targetImage, Vector2.create(8, 40), size);
	});
	check(readPixel(orderPixels, 10, 10).join() === "200,100,50" && readPixel(orderPixels, 10, 42).join() === "10,20,30", "사이에 다시 그리면 앞 것은 앞 내용, 뒤 것은 새 내용 " + readPixel(orderPixels, 10, 10) + " " + readPixel(orderPixels, 10, 42));
	target.destroy();
	check(targetImage.width === 0 && targetImage.getTexture() === null, "지우면 크기 0");
	check(readPixel(drawFrame(() => graphic.drawNode(spriteNode)), 10, 10).join() === "64,96,128", "지운 타깃의 그림은 그리지 않는다");
	target.resize(32, 16);
	graphic.applySettings(null);
	fillTarget([120, 110, 100]);
	check(readPixel(drawFrame(() => graphic.drawNode(spriteNode)), 10, 10).join() === "120,110,100", "지운 타깃을 다시 지으면 다시 그린다");
	target.destroy();
	target.resize(32, 16);
	graphic.applySettings(null);
	fillTarget([90, 80, 70]);
	check(readPixel(drawFrame(() => graphic.drawNode(spriteNode)), 10, 10).join() === "90,80,70", "같은 크기로 다시 지으면 새 텍스처를 그린다");
	target.resize(16, 16);
	check(targetImage.width === 16 && targetImage.height === 16, "크기를 바꾸면 그림 크기도 바뀐다");
	const shadowImage = new ShadowImage();
	shadowImage.setImage(targetImage);
	check(shadowImage.getImage() !== targetImage, "ShadowImage 는 렌더 타깃 그림을 받지 않는다");

	// 4. 멀티샘플 가장자리. (흰 세모를 흰 바탕에)
	const createProgram = (vertexSource, fragmentSource) => {
		const program = gl.createProgram();
		for (const [shaderType, shaderSource] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
			const shader = gl.createShader(shaderType);
			gl.shaderSource(shader, shaderSource);
			gl.compileShader(shader);
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		return program;
	};
	const vertexArray = gl.createVertexArray();
	const drawWithProgram = (program) => {
		gl.useProgram(program);
		gl.bindVertexArray(vertexArray);
		gl.disable(gl.BLEND);
		gl.disable(gl.DEPTH_TEST);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	};
	const triangleProgram = createProgram(
		"#version 300 es\nvoid main() {\n\tvec2 corners[3] = vec2[3](vec2(-0.9, -0.8), vec2(0.8, -0.3), vec2(-0.2, 0.9));\n\tgl_Position = vec4(corners[gl_VertexID], 0.0, 1.0);\n}\n",
		"#version 300 es\nprecision highp float;\nout vec4 outputColor;\nvoid main() {\n\toutputColor = vec4(1.0);\n}\n",
	);
	const multisampleTarget = new RenderTarget(gl, 32, 32, true, { sampleCount: 4 });
	graphic.applySettings(null);
	multisampleTarget.render(graphic, () => drawWithProgram(triangleProgram));
	const { pixels: trianglePixels } = multisampleTarget.readPixels();
	let edgePixelCount = 0;
	let isPremultiplied = true;
	for (let offset = 0; offset < trianglePixels.length; offset += 4) {
		edgePixelCount += trianglePixels[offset + 3] > 0 && trianglePixels[offset + 3] < 255 ? 1 : 0;
		isPremultiplied = isPremultiplied && trianglePixels[offset] === trianglePixels[offset + 3];
	}
	check(edgePixelCount > 10 && isPremultiplied, "푼 가장자리는 미리 곱한 알파다 (가장자리 화소 " + edgePixelCount + ")");
	const whitePixels = drawFrame(() => graphic.drawImage(multisampleTarget.getColorImage(), Vector2.create(16, 16), Vector2.create(32, 32)), "#ffffff");
	check(whitePixels.every((value) => value >= 254), "흰 바탕에 얹은 흰 세모에 검은 테가 없다");
	multisampleTarget.destroy();

	// 5. 굽기. (색 0 ~ 255 와 알파 0 ~ 255 의 모든 짝)
	const pairProgram = createProgram(
		"#version 300 es\nvoid main() {\n\tgl_Position = vec4(vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0, 0.0, 1.0);\n}\n",
		"#version 300 es\nprecision highp float;\nout vec4 outputColor;\nvoid main() {\n\tvec2 cell = floor(gl_FragCoord.xy);\n\toutputColor = vec4(cell.x, 255.0 - cell.x, 0.0, cell.y) / 255.0;\n}\n",
	);
	const pairTarget = new RenderTarget(gl, 256, 256, false);
	pairTarget.render(graphic, () => drawWithProgram(pairProgram));
	const pairPixels = pairTarget.readPixels();
	const pairImage = pairTarget.readImage();
	let readMismatchCount = 0;
	for (let y = 0; y < 256; ++y) {
		for (let x = 0; x < 256; ++x) {
			const offset = (y * 256 + x) * 4;
			const expected = [x, 255 - x, 0, 255 - y];
			readMismatchCount += expected.every((value, channel) => pairPixels.pixels[offset + channel] === value) ? 0 : 1;
		}
	}
	check(pairPixels.width === 256 && pairPixels.height === 256 && readMismatchCount === 0, "readPixels 는 그린 바이트를 위 줄부터 준다 (다른 화소 " + readMismatchCount + ")");
	const uploadedTexture = graphic.getImageTextureCache().getTexture(pairImage, true);
	const uploadedFramebuffer = gl.createFramebuffer();
	gl.bindFramebuffer(gl.FRAMEBUFFER, uploadedFramebuffer);
	gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, uploadedTexture, 0);
	const uploadedPixels = new Uint8Array(256 * 256 * 4);
	gl.readPixels(0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, uploadedPixels);
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	gl.deleteFramebuffer(uploadedFramebuffer);
	let bakeMismatchCount = 0;
	for (let y = 0; y < 256; ++y) {
		for (let x = 0; x < 256; ++x) {
			const offset = (y * 256 + x) * 4;
			const expected = [x, 255 - x, 0, Math.max(255 - y, x, 255 - x)];
			bakeMismatchCount += expected.every((value, channel) => uploadedPixels[offset + channel] === value) ? 0 : 1;
		}
	}
	check(bakeMismatchCount === 0, "구운 그림을 올린 텍스처가 바이트까지 같다 (다른 화소 " + bakeMismatchCount + ")");
	pairTarget.destroy();
	const floatTarget = new RenderTarget(gl, 2, 2, false, { useFloatColor: true });
	floatTarget.bind();
	gl.clearColor(0.5, 1.5, -1, 0.25);
	gl.clear(gl.COLOR_BUFFER_BIT);
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	check(Array.from(floatTarget.readPixels().pixels.slice(0, 4)).join() === "128,255,0,64", "실수 색은 0 ~ 1 로 잘라 읽는다 " + floatTarget.readPixels().pixels.slice(0, 4));
	floatTarget.destroy();
	let bakeViewport = null;
	const bakedImage = RenderTarget.bakeImage(graphic, 32, 16, () => {
		bakeViewport = Array.from(gl.getParameter(gl.VIEWPORT));
		drawCells();
	});
	check(bakeViewport.join() === "0,0,32,16" && gl.getParameter(gl.FRAMEBUFFER_BINDING) === null, "bakeImage 는 뷰포트를 그림에 맞추고 앞의 프레임버퍼로 돌린다 " + bakeViewport);
	const bakedDifference = readMaximumDifference(drawFrame(() => graphic.drawImage(bakedImage, position, size)), basePixels);
	check(bakedDifference === 0, "구운 그림은 살아 있는 그림과 화소가 같다 (가장 큰 차이 " + bakedDifference + ")");
	check(target.readImage(1) === null && floatTarget.readImage() === null, "없는 어태치먼트와 지운 타깃은 null");

	// 6. 투명도 층 안에서 크기를 바꾸고 그리기.
	const layerPixels = drawFrame(() => {
		graphic.setGlobalAlpha(0.5);
		graphic.beginOpacityLayer();
		target.resize(24, 24);
		fillTarget([255, 0, 0]);
		graphic.drawImage(targetImage, Vector2.create(0, 0), Vector2.create(24, 24));
		graphic.setFillColor("#ffffff");
		graphic.drawRect(Rect.create(32, 32, 16, 16));
		graphic.endOpacityLayer();
		graphic.setGlobalAlpha(1);
	});
	check(isNear(readPixel(layerPixels, 10, 10), [160, 48, 64], 1) && isNear(readPixel(layerPixels, 40, 40), [160, 176, 192], 1), "투명도 층 안에서 크기를 바꿔도 층에 그린다 " + readPixel(layerPixels, 10, 10) + " " + readPixel(layerPixels, 40, 40));
	target.destroy();

	// 7. ToonView3D 의 전역 알파와 틴트.
	const viewNode = new WorldNode();
	viewNode.setPivot(Pivot.topLeft);
	viewNode.setLocalPosition(Vector2.create(8.25, 4.5));
	viewNode.setContentSizeXY(44, 48);
	const view = viewNode.addComponent(ToonView3D);
	view.getCamera().setPerspective(0.8, 0.1, 100);
	view.getCamera().lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const builder = new MeshBuilder();
	builder.addPart(createSphereGeometry(0.8, 32, 20), Matrix4.createIdentity(), "#f0b080");
	const arrays = builder.readArrays();
	const queue = new ToonDrawQueue();
	let mesh = null;
	view.setDrawCallback((renderer, camera) => {
		if (mesh === null) {
			mesh = renderer.createMesh(arrays);
		}
		queue.clear();
		queue.addMesh(mesh, Matrix4.createIdentity());
		queue.draw(renderer, camera);
	});
	const drawView = (opacity, tintColor = null) => {
		viewNode.setLocalOpacity(opacity);
		return drawFrame(() => {
			graphic.setImageTintColor(tintColor);
			graphic.drawNode(viewNode);
			graphic.setImageTintColor(null);
		});
	};
	const emptyPixels = drawFrame(() => {});
	check(view.isAlphaAndTintFollowing() === false, "처음에는 따르지 않는다");
	const viewPixels = drawView(1);
	check(readPixel(viewPixels, 30, 28).join() !== "64,96,128", "공이 그려진다 " + readPixel(viewPixels, 30, 28));
	check(readMaximumDifference(drawView(0.5), viewPixels) === 0, "따르지 않으면 투명도와 상관없이 화소가 같다");
	view.setAlphaAndTintFollowing(true);
	check(readMaximumDifference(drawView(1), viewPixels) === 0, "따라도 알파 1 에서는 화소가 같다");
	const halfPixels = drawView(0.5);
	// 판의 크기가 화면과 달라 정점 자리의 반올림이 갈린다. 음영 경계의 몇 화소만 조금 다르고, 윤곽이 어긋나면 차이가 수십이다.
	let halfDifference = 0;
	let halfDifferentCount = 0;
	for (let index = 0; index < halfPixels.length; ++index) {
		const difference = Math.abs(halfPixels[index] - (viewPixels[index] + emptyPixels[index]) * 0.5);
		halfDifference = Math.max(halfDifference, difference);
		halfDifferentCount += difference > 1 ? 1 : 0;
	}
	check(halfDifference <= 8 && halfDifferentCount <= 40, "알파 0.5 는 바탕과 반씩 섞이고 윤곽이 같은 자리다 (가장 큰 차이 " + halfDifference + ", 1 넘게 다른 값 " + halfDifferentCount + ")");
	check(readMaximumDifference(drawView(0), emptyPixels) === 0, "알파 0 은 그리지 않는다");
	const tintPixels = drawView(1, new Color(1, 0, 1, 1));
	let isTintMatched = true;
	for (let y = 0; y < SIZE; ++y) {
		for (let x = 0; x < SIZE; ++x) {
			const isSphere = readPixel(viewPixels, x, y).join() !== "64,96,128";
			isTintMatched = isTintMatched && readPixel(tintPixels, x, y).join() === (isSphere ? "255,0,255" : "64,96,128");
		}
	}
	check(isTintMatched, "틴트는 3D 의 실루엣 안쪽만 덮는다 " + readPixel(tintPixels, 30, 28));
	view.setRenderScale(0.5);
	const scaledHalfPixels = drawView(0.5);
	view.setAlphaAndTintFollowing(false);
	const scaledPixels = drawView(0.5);
	const scaledMix = readPixel(scaledPixels, 30, 28).map((value, channel) => (value + readPixel(emptyPixels, 30, 28)[channel]) * 0.5);
	check(isNear(readPixel(scaledHalfPixels, 30, 28), scaledMix, 1), "렌더 스케일 0.5 에서도 알파가 걸린다 " + readPixel(scaledHalfPixels, 30, 28));
	const errorCode = gl.getError();
	check(errorCode === gl.NO_ERROR, "GL 오류가 없다 (" + errorCode + ")");
	return resultList;
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, protocolTimeout: 540000, timeout: 180000 });
let resultList = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.log("페이지 오류: " + error.message));
	await gotoPage(page, "http://127.0.0.1:" + port + "/", { timeout: 180000 });
	resultList = await page.evaluate(runPageTest);
}
finally {
	await browser.close();
	server.close();
}
const failedList = resultList.filter((result) => !result.isPassed);
for (const result of failedList) {
	console.log("  실패: " + result.message);
}
for (const result of resultList) {
	check(result.isPassed, result.message);
}
finish("렌더 타깃 그림 크롬 시험");
