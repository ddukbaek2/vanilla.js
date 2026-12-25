//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector2 } from "../../base/vector2.js";
import { Rect } from "../../base/rect.js";
import * as Math from "../../base/math.js";
import { ImageAsset } from "../../resource/imageasset.js";
import { Graphic } from "../graphic.js";
import { CompressedImage } from "../graphic/compressedimage.js";
import { RenderTargetImage } from "../graphic/rendertargetimage.js";
import { Paint } from "./paint.js";
import { Color } from "../../base/color.js";

const geometryKeyContentSize = Vector2.zero(); // writeGeometryKey 가 노드의 내용 크기를 복제본 없이 받는 곳.


//==============================================================================
// 스프라이트 모드.
//==============================================================================
export const SpriteDrawMode = {
	simple: "simple", // 이미지 영역을 그대로 그린다.
	sliced: "sliced", // 아홉 조각으로 잘라 모서리는 늘리지 않고 그린다. (그림 영역 조각이 있으면 그 조각 안에서, 없으면 그림 전체)
	tiled: "tiled", // 이미지를 타일처럼 반복해 그린다.
}


//==============================================================================
// 스프라이트 블렌드 모드. (Canvas2D globalCompositeOperation 대응)
// - 26 가지 모두 Graphic.setBlendMode 가 그린다. 포터 더프 연산자, lighter, multiply, screen 은 고정 블렌딩,
//   overlay 부터 luminosity 까지 13 가지는 그릴 영역 아래를 떠 와 셰이더로 섞는다. (W3C Compositing and Blending Level 1 공식, 그리기마다 영역 복사가 들고 묶어 그리지 않는다)
// - Canvas2D 는 source-in, source-out, destination-in, destination-atop, copy 가 그린 도형 밖(자르기 안 전체)도 지우지만, Graphic 은 그린 도형 안만 바꾼다.
//==============================================================================
export const SpriteBlendMode = {
	normal:          "source-over",      // 기본 알파 합성.
	sourceIn:        "source-in",        // 교차 영역만 출력 (배경 알파 마스크).
	sourceOut:       "source-out",       // 교차 외 영역만 출력.
	sourceAtop:      "source-atop",      // 배경 위에 교차 영역만 합성.
	destinationOver: "destination-over", // 배경 아래에 합성.
	destinationIn:   "destination-in",   // 배경에서 교차 영역만 유지.
	destinationOut:  "destination-out",  // 배경에서 교차 외 영역만 유지.
	destinationAtop: "destination-atop", // 배경 위에 교차 영역만 유지.
	lighter:         "lighter",          // 색상 덧셈 (Add).
	copy:            "copy",             // 소스만 출력 (배경 무시).
	xor:             "xor",              // 교차 영역 제외.
	multiply:        "multiply",         // 곱셈 합성 (어두워짐).
	screen:          "screen",           // 스크린 합성 (밝아짐).
	overlay:         "overlay",          // 오버레이 (명암 강조).
	darken:          "darken",           // 어두운 픽셀 선택.
	lighten:         "lighten",          // 밝은 픽셀 선택.
	colorDodge:      "color-dodge",      // 컬러 닷지 (밝아짐).
	colorBurn:       "color-burn",       // 컬러 번 (어두워짐).
	hardLight:       "hard-light",       // 하드 라이트.
	softLight:       "soft-light",       // 소프트 라이트.
	difference:      "difference",       // 차이값 합성.
	exclusion:       "exclusion",        // 차이값 합성 (낮은 대비).
	hue:             "hue",              // 색조만 적용.
	saturation:      "saturation",       // 채도만 적용.
	color:           "color",            // 색조+채도 적용.
	luminosity:      "luminosity",       // 밝기만 적용.
}


//==============================================================================
// 그릴 때마다 고쳐 쓰는 벡터. (graphic 의 그리기 함수는 받은 벡터를 그 자리에서 읽기만 하고 들고 있지 않는다)
//==============================================================================
const spritePosition = Vector2.zero(); // 그리는 왼쪽 위. (늘 0, 0)
const spriteContentSize = Vector2.zero(); // 노드의 내용 크기.


let isUnsupportedImageWarned = false; // 받지 못하는 그림 경고를 이미 냈는지.

//==============================================================================
// 그릴 수 있는 그림 원천인지. (HTMLImageElement, HTMLCanvasElement, OffscreenCanvas, ImageBitmap, CompressedImage, 텍스처 캐시가 올리는 꼴과 올리지 않고 그대로 쓰는 RenderTargetImage)
// - 그림을 받는 2D 컴포넌트(Sprite, ShadowImage, ImageScroller)가 같이 쓴다.
//==============================================================================
/**
 * @param { any } image 볼 값.
 * @returns { boolean } 그릴 수 있는 원천이면 참. (이 꼴이 없는 환경이면 그 꼴은 거짓)
 */
export function isDrawableImageSource(image) {
	if (typeof HTMLImageElement !== "undefined" && image instanceof HTMLImageElement) {
		return true;
	}
	if (typeof HTMLCanvasElement !== "undefined" && image instanceof HTMLCanvasElement) {
		return true;
	}
	if (typeof OffscreenCanvas !== "undefined" && image instanceof OffscreenCanvas) {
		return true;
	}
	if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) {
		return true;
	}
	if (image instanceof RenderTargetImage || image instanceof CompressedImage) {
		return true;
	}
	return false;
}


//==============================================================================
// 스프라이트 출력자 컴포넌트.
//==============================================================================
/**
 * @example <caption>스프라이트 시트의 한 칸 그리기</caption>
 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, WorldNode, Sprite, ImageAsset } from "./build/vanilla.js";
 *
 * class MainScene extends Scene {
 * 	async load(engine) {
 * 		await super.load(engine);
 * 		const imageAsset = new ImageAsset();
 * 		await imageAsset.load("examples/assets/spritesheet.png");
 * 		const spriteNode = new WorldNode();
 * 		spriteNode.setContentSize(Vector2.create(200, 200));
 * 		spriteNode.setLocalPosition(Vector2.create(320, 180));
 * 		const sprite = spriteNode.addComponent(Sprite);
 * 		sprite.setImage(imageAsset);
 * 		sprite.setImageRect(Rect.create(0, 0, 200, 200));
 * 		sprite.setHorizontalFlip(true);
 * 		const root = this.getRoot();
 * 		root.addChild(spriteNode);
 * 	}
 * }
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
 * const engine = new Engine(engineConfiguration);
 * engine.run(new MainScene());
 */
export class Sprite extends Paint {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { HTMLImageElement } */ #image;
	/** @private @type { string } */ #imagePath; // 그림 경로. (UIDocument 가 그림 대신 적고 읽는다, 그리기에는 쓰지 않는다)
	/** @private @type { Rect } */ #imageRect;
	/** @private @type { boolean } */ #isHorizontalFlip;
	/** @private @type { boolean } */ #isVerticalFlip;
	/** @private @type { string } */ #spriteDrawMode;
	/** @private @type { string } */ #spriteBlendMode;
	/** @private @type { Rect } */ #nineSlice;
	/** @private @type { number } */ #nineSliceScale; // 나인 슬라이스 테두리의 그릴 배율.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @construct
	 */
	constructor() {
		super();
		this.setComponentType("Sprite");
		this.#imagePath = "";
		this.#image = null;
		this.#imageRect = Rect.zero();
		this.#isHorizontalFlip = false;
		this.#isVerticalFlip = false;
		this.#spriteDrawMode = SpriteDrawMode.simple;
		this.#spriteBlendMode = SpriteBlendMode.normal;
		this.#nineSlice = Rect.zero();
		this.#nineSliceScale = 1;
		super.setColor(Color.transparent());
	}

	//==============================================================================
	// 갱신.
	//==============================================================================
	/**
	 * @param { number } timeDelta 지난 프레임부터의 시간. (초)
	 */
	tick(timeDelta) {
		super.tick(timeDelta);
	}

	//==============================================================================
	// tick 이 할 일이 있는지. (그리기만 하므로 거짓, 하위 클래스가 tick 을 다시 정의하면 참)
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } tick 이 할 일이 있으면 참.
	 */
	isTickNeeded() {
		return this.tick !== Sprite.prototype.tick;
	}

	//==============================================================================
	// 출력.
	//==============================================================================
	/**
	 * @param { Graphic } graphic 그래픽.
	 */
	draw(graphic) {
		const image = this.getImage();
		const color = super.getColor();

		// 일반 사각형 출력.
		if (image === null || image === undefined) {
			super.draw(graphic);
			return;
		}

		const node = this.getNode();
		if (!node) return;

		// 위치와 내용 크기(그리는 크기)는 복제본 없이 모듈의 벡터에 적는다.
		const position = spritePosition;
		const contentSize = spriteContentSize;
		if (typeof node.copyContentSizeTo === "function") {
			node.copyContentSizeTo(contentSize);
		}
		else {
			const nodeContentSize = node.getContentSize();
			contentSize.set(nodeContentSize.x, nodeContentSize.y);
		}
		const isHorizontalFlip = this.isHorizontalFlip();
		const isVerticalFlip = this.isVerticalFlip();
		const isFlipped = isHorizontalFlip || isVerticalFlip;
		const spriteBlendMode = this.getSpriteBlendMode();
		const spriteDrawMode = this.getSpriteDrawMode();

		// 슬라이스드 모드에서 컨텐츠 크기가 배율을 곱한 나인슬라이스 경계 합보다 작으면 출력 안 함.
		if (spriteDrawMode === SpriteDrawMode.sliced) {
			const nineSlice = this.getNineSlice();
			const nineSliceScale = this.getNineSliceScale();
			const left = nineSlice.position.x * nineSliceScale;
			const top = nineSlice.position.y * nineSliceScale;
			const right = nineSlice.size.x * nineSliceScale;
			const bottom = nineSlice.size.y * nineSliceScale;
			if (contentSize.x < left + right || contentSize.y < top + bottom) {
				return;
			}
		}

		// 블렌드 모드 설정.
		graphic.setBlendMode(spriteBlendMode);

		// 컬러 틴트 설정. (알파가 0 초과일 때만, 이미지 실루엣 안쪽에만 색을 덮음)
		if (color.alpha > 0) {
			graphic.setImageTintColor(color);
		}

		// 뒤집기는 내용 영역의 가운데를 축으로 거울처럼 뒤집는다. (그림은 내용 영역 안에 남고, 조각, 나인 슬라이스, 타일 모두 같다)
		if (isFlipped) {
			graphic.pushState();
			graphic.translate(isHorizontalFlip ? contentSize.x : 0, isVerticalFlip ? contentSize.y : 0);
			graphic.scale(isHorizontalFlip ? -1 : 1, isVerticalFlip ? -1 : 1);
		}

		// 드로우 모드에 따라 이미지 출력.
		switch (spriteDrawMode) {
			case SpriteDrawMode.simple: {
					// 이미지 소스 조정.
					// 영역이 없으면 사각 영역을 새로 만들지 않고 그림 전체를 바로 그린다.
					const imageRect = this.getImageRect();
					if (imageRect === null || imageRect === undefined || imageRect.isZero()) {
						graphic.drawImageWithSourceAndDestination(image, 0, 0, image.width, image.height, position.x, position.y, contentSize.x, contentSize.y);
					}
					else {
						graphic.drawImageWithImageRect(image, position, contentSize, imageRect);
					}
					break;
				}
			case SpriteDrawMode.sliced: {
					// 그림 영역 조각이 있으면 그 조각 안에서 아홉 조각. (아틀라스 프레임, 비었으면 그림 전체)
					const nineSlice = this.getNineSlice();
					graphic.drawImageWithImageRectAndNineSliceScale(image, position, contentSize, this.getImageRect(), nineSlice, this.getNineSliceScale());
					break;
				}
			case SpriteDrawMode.tiled: {
					// 이미지 소스 조정.
					let imageRect = this.getImageRect();
					if (imageRect === null || imageRect === undefined || imageRect.isZero()) {
						imageRect = Rect.create(0, 0, image.width, image.height);
					}

					const tileWidth = Math.ceil(imageRect.width);
					const tileHeight = Math.ceil(imageRect.height);
					const fillWidth = Math.abs(contentSize.x);
					const fillHeight = Math.abs(contentSize.y);

					// 클리핑 후 수동 타일 반복.
					graphic.pushState();
					graphic.translate(position.x, position.y);
					graphic.beginClipRect(Rect.create(0, 0, fillWidth, fillHeight));
					for (let ty = 0; ty < fillHeight; ty += tileHeight) {
						for (let tx = 0; tx < fillWidth; tx += tileWidth) {
							graphic.drawImageWithSourceAndDestination(
								image,
								imageRect.position.x, imageRect.position.y,
								imageRect.width, imageRect.height,
								tx, ty, tileWidth, tileHeight
							);
						}
					}
					graphic.endClipRect();
					graphic.popState();
					break;
				}
		}

		if (isFlipped) {
			graphic.popState();
		}

		// 컬러 틴트 해제.
		if (color.alpha > 0) {
			graphic.setImageTintColor(null);
		}

		// 블렌드 모드 복원.
		graphic.setBlendMode(SpriteBlendMode.normal);
	}

	//==============================================================================
	// 내용 영역 안에서만 그리는지 반환.
	// - 조각, 나인 슬라이스, 타일 모두 내용 영역 안에 그리고, 뒤집어도 영역 안에서 뒤집으므로 true.
	// - draw 를 덮어쓴 하위 클래스는 어디에 그리는지 모르므로 false. (그 클래스가 이 함수도 덮어써 알린다)
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } 내용 영역 안에서만 그리면 참.
	 */
	isDrawnInsideContent() {
		if (this.draw !== Sprite.prototype.draw) {
			return false;
		}
		return true;
	}

	//==============================================================================
	// 그리기 입력을 기하 캐시 열쇠에 적기. (그림과 그 크기, 색, 뒤집기, 그리기 꼴, 섞기, 그림 사각형, 나인 슬라이스와 그 배율, 모서리 반지름, 내용 크기, 그러데이션)
	// - 그림 크기도 적어, 받는 중이던 그림이 다 받아지면 다시 셈한다.
	// - draw 를 덮어쓴 하위 클래스는 무엇을 읽는지 모르므로 false. (그 클래스가 이 함수도 덮어써 알린다)
	//==============================================================================
	/**
	 * @override
	 * @param { GeometryKey } geometryKey 입력을 적을 열쇠.
	 * @returns { boolean } 입력을 적었으면 참.
	 */
	writeGeometryKey(geometryKey) {
		if (this.draw !== Sprite.prototype.draw) {
			return false;
		}
		const node = this.getNode();
		if (!node) {
			return false;
		}
		const image = this.getImage();
		geometryKey.add(image);
		if (image !== null && image !== undefined) {
			geometryKey.add(image.width);
			geometryKey.add(image.height);
		}
		const color = super.getColor();
		geometryKey.add(color);
		if (color !== null && typeof color === "object") {
			geometryKey.add(color.red);
			geometryKey.add(color.green);
			geometryKey.add(color.blue);
			geometryKey.add(color.alpha);
		}
		geometryKey.add(this.getRoundSize());
		geometryKey.add(this.isHorizontalFlip());
		geometryKey.add(this.isVerticalFlip());
		geometryKey.add(this.getSpriteDrawMode());
		geometryKey.add(this.getSpriteBlendMode());
		const imageRect = this.getImageRect();
		geometryKey.add(imageRect);
		if (imageRect !== null && imageRect !== undefined) {
			geometryKey.add(imageRect.position.x);
			geometryKey.add(imageRect.position.y);
			geometryKey.add(imageRect.size.x);
			geometryKey.add(imageRect.size.y);
		}
		const nineSlice = this.getNineSlice();
		geometryKey.add(nineSlice);
		if (nineSlice !== null && nineSlice !== undefined) {
			geometryKey.add(nineSlice.position.x);
			geometryKey.add(nineSlice.position.y);
			geometryKey.add(nineSlice.size.x);
			geometryKey.add(nineSlice.size.y);
		}
		geometryKey.add(this.getNineSliceScale());
		const contentSize = geometryKeyContentSize;
		if (typeof node.copyContentSizeTo === "function") {
			node.copyContentSizeTo(contentSize);
		}
		else {
			const nodeContentSize = node.getContentSize();
			contentSize.set(nodeContentSize.x, nodeContentSize.y);
		}
		geometryKey.add(contentSize.x);
		geometryKey.add(contentSize.y);
		this.writeLinearGradientGeometryKey(geometryKey);
		return true;
	}

	//==============================================================================
	// 스프라이트 출력 모드 설정.
	//==============================================================================
	/**
	 * @param { string } spriteDrawMode 그리는 방식. ("simple", "sliced", "tiled")
	 */
	setSpriteDrawMode(spriteDrawMode) {
		this.#spriteDrawMode = spriteDrawMode;
	}

	//==============================================================================
	// 스프라이트 출력 모드 반환.
	//==============================================================================
	/**
	 * @returns { string } 그리는 방식. ("simple", "sliced", "tiled")
	 */
	getSpriteDrawMode() {
		return this.#spriteDrawMode;
	}

	//==============================================================================
	// 스프라이트 블렌드 모드 설정.
	//==============================================================================
	/**
	 * @param { string } spriteBlendMode 섞는 방식. (Canvas2D globalCompositeOperation 이름, 처음은 "source-over")
	 */
	setSpriteBlendMode(spriteBlendMode) {
		this.#spriteBlendMode = spriteBlendMode;
	}

	//==============================================================================
	// 스프라이트 블렌드 모드 반환.
	//==============================================================================
	/**
	 * @returns { string } 섞는 방식. (Canvas2D globalCompositeOperation 이름)
	 */
	getSpriteBlendMode() {
		return this.#spriteBlendMode;
	}

	//==============================================================================
	// 나인슬라이스 영역 설정.
	//==============================================================================
	/**
	 * @param { Rect } nineSlice 나인 슬라이스 경계. (position.x 왼쪽, position.y 위, size.x 오른쪽, size.y 아래 두께, 픽셀, "sliced" 에서 쓴다, 그림 영역 조각이 있으면 그 조각의 가장자리에서 잰다)
	 * @example <caption>나인 슬라이스로 늘려 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, WorldNode, Sprite, ImageAsset } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const imageAsset = new ImageAsset();
	 * 		await imageAsset.load("assets/icons/icon.png");
	 * 		const panelNode = new WorldNode();
	 * 		panelNode.setContentSize(Vector2.create(300, 120));
	 * 		panelNode.setLocalPosition(Vector2.create(320, 180));
	 * 		const sprite = panelNode.addComponent(Sprite);
	 * 		sprite.setImage(imageAsset);
	 * 		sprite.setSpriteDrawMode("sliced");
	 * 		sprite.setNineSlice(Rect.create(40, 40, 40, 40));
	 * 		const root = this.getRoot();
	 * 		root.addChild(panelNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setNineSlice(nineSlice) {
		this.#nineSlice = nineSlice;
	}

	//==============================================================================
	// 나인슬라이스 영역 반환.
	//==============================================================================
	/**
	 * @returns { Rect } 나인 슬라이스 경계.
	 */
	getNineSlice() {
		return this.#nineSlice;
	}

	//==============================================================================
	// 나인슬라이스 테두리 배율 설정. (고해상도로 만든 판 그림의 테두리를 화면에서 줄이거나 늘린다)
	// - 테두리의 그릴 두께는 그림에서의 두께에 배율을 곱한 값이다. (유니티 Image 의 pixelsPerUnitMultiplier 와는 역수)
	// - 내용 크기가 배율을 곱한 두께의 합보다 작으면 그리지 않는다.
	//==============================================================================
	/**
	 * @param { number } nineSliceScale 테두리 배율. ("sliced" 에서 쓴다, 1 이면 그림의 픽셀 그대로, 0.5 면 반 두께, 0 이하는 0 이고 테두리 없이 가운데만 늘려 그린다, 유한한 수가 아니면 무시한다, 처음 1)
	 * @example <caption>두 배 크기로 만든 판 그림의 테두리를 반으로 줄여 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, WorldNode, Sprite, ImageAsset } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const imageAsset = new ImageAsset();
	 * 		await imageAsset.load("assets/icons/icon.png");
	 * 		const panelNode = new WorldNode();
	 * 		panelNode.setContentSize(Vector2.create(300, 120));
	 * 		panelNode.setLocalPosition(Vector2.create(320, 180));
	 * 		const sprite = panelNode.addComponent(Sprite);
	 * 		sprite.setImage(imageAsset);
	 * 		sprite.setSpriteDrawMode("sliced");
	 * 		sprite.setNineSlice(Rect.create(40, 40, 40, 40));
	 * 		sprite.setNineSliceScale(0.5);
	 * 		const root = this.getRoot();
	 * 		root.addChild(panelNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setNineSliceScale(nineSliceScale) {
		if (!System.Number.isFinite(nineSliceScale)) {
			return;
		}
		this.#nineSliceScale = Math.max(nineSliceScale, 0);
	}

	//==============================================================================
	// 나인슬라이스 테두리 배율 반환.
	//==============================================================================
	/**
	 * @returns { number } 테두리 배율. (처음 1)
	 */
	getNineSliceScale() {
		return this.#nineSliceScale;
	}

	//==============================================================================
	// 이미지 설정.
	//==============================================================================
	/**
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage | CompressedImage | ImageAsset } image 그림. (그릴 수 있는 원천인 HTMLImageElement, HTMLCanvasElement, OffscreenCanvas, ImageBitmap, RenderTargetImage(RenderTarget.getColorImage), CompressedImage(CompressedTexture.getImage)나 ImageAsset, null 이나 undefined 면 비운다, 그 밖의 꼴은 한 번 경고하고 무시한다)
	 * @example <caption>캔버스에 그린 것을 스프라이트로</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, WorldNode, Sprite } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const canvas = document.createElement("canvas");
	 * 		canvas.width = 64;
	 * 		canvas.height = 64;
	 * 		const canvasRenderingContext = canvas.getContext("2d");
	 * 		canvasRenderingContext.fillStyle = "#ff6600";
	 * 		canvasRenderingContext.fillRect(0, 0, 64, 64);
	 * 		const spriteNode = new WorldNode();
	 * 		spriteNode.setContentSize(Vector2.create(128, 128));
	 * 		spriteNode.setLocalPosition(Vector2.create(320, 180));
	 * 		const sprite = spriteNode.addComponent(Sprite);
	 * 		sprite.setImage(canvas);
	 * 		const root = this.getRoot();
	 * 		root.addChild(spriteNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setImage(image) {
		if (image === null || image === undefined) {
			this.#image = null;
		}
		else if (image instanceof ImageAsset) {
			this.#image = image.image;
		}
		else if (isDrawableImageSource(image)) {
			this.#image = image;
		}
		else if (!isUnsupportedImageWarned) {
			// 받지 못하는 값은 조용히 버리지 않고 한 번 알린다.
			isUnsupportedImageWarned = true;
			console.warn("Sprite.setImage: 그릴 수 없는 그림이라 무시한다. (ImageAsset, HTMLImageElement, HTMLCanvasElement, OffscreenCanvas, ImageBitmap, RenderTargetImage, CompressedImage 만 받는다)");
		}
	}

	//==============================================================================
	// 이미지 반환.
	//==============================================================================
	/**
	 * @returns { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage | CompressedImage } 그림. (없으면 null)
	 */
	getImage() {
		return this.#image;
	}

	//==============================================================================
	// 그림 경로 설정. (적어 두기만 하고 그림을 읽지 않는다, UIDocument 가 그림 대신 이 경로를 적고 읽는다)
	//==============================================================================
	/**
	 * @param { string } imagePath 그림 경로.
	 */
	setImagePath(imagePath) {
		this.#imagePath = imagePath ?? "";
	}

	//==============================================================================
	// 그림 경로 반환. (정하지 않았으면 빈 글)
	//==============================================================================
	/**
	 * @returns { string } 그림 경로. (정하지 않았으면 빈 글)
	 * @example <caption>그림 경로를 적고 다시 읽기</caption>
	 * import { Sprite } from "./build/vanilla.js";
	 *
	 * const sprite = new Sprite();
	 * console.log(sprite.getImagePath() === "");
	 * sprite.setImagePath("images/coin.png");
	 * console.log(sprite.getImagePath());
	 */
	getImagePath() {
		return this.#imagePath;
	}

	//==============================================================================
	// 조각 걸기. (Frame 의 그림과 그 안의 영역을 함께 건다, null 이면 그림을 비운다, SpriteAtlas.readFrame)
	//==============================================================================
	/**
	 * @param { Frame | null } frame 걸 조각. (null 이면 그림을 비운다)
	 * @example <caption>Frame 으로 조각 걸기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, WorldNode, Sprite, Frame, ImageAsset } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const imageAsset = new ImageAsset();
	 * 		await imageAsset.load("examples/assets/spritesheet.png");
	 * 		const frame = new Frame(imageAsset.image, Rect.create(200, 0, 200, 200));
	 * 		const spriteNode = new WorldNode();
	 * 		spriteNode.setContentSize(Vector2.create(200, 200));
	 * 		spriteNode.setLocalPosition(Vector2.create(320, 180));
	 * 		const sprite = spriteNode.addComponent(Sprite);
	 * 		sprite.setFrame(frame);
	 * 		const root = this.getRoot();
	 * 		root.addChild(spriteNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setFrame(frame) {
		if (frame === null || frame === undefined) {
			this.setImage(null);
			return;
		}
		const image = frame.getImage();
		const imageRect = frame.getImageRect();
		this.setImage(image);
		this.setImageRect(imageRect);
	}

	//==============================================================================
	// 이미지 영역 설정.
	//==============================================================================
	/**
	 * @param { Rect } imageRect 그림 안에서 그릴 영역. (픽셀, 비어 있으면 그림 전체)
	 */
	setImageRect(imageRect) {
		this.#imageRect = imageRect;
	}

	//==============================================================================
	// 이미지 영역 반환.
	//==============================================================================
	/**
	 * @returns { Rect } 그림 안에서 그릴 영역.
	 */
	getImageRect() {
		return this.#imageRect;
	}

	//==============================================================================
	// 이미지 뒤집기 여부 설정.
	//==============================================================================
	/**
	 * @param { boolean } flip 참이면 좌우로 뒤집는다.
	 */
	setHorizontalFlip(flip) {
		this.#isHorizontalFlip = flip;
	}

	//==============================================================================
	// 이미지 뒤집기 여부 설정.
	//==============================================================================
	/**
	 * @param { boolean } flip 참이면 위아래로 뒤집는다.
	 */
	setVerticalFlip(flip) {
		this.#isVerticalFlip = flip;
	}

	//==============================================================================
	// 이미지 뒤집기 여부 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 좌우로 뒤집었으면 참.
	 */
	isHorizontalFlip() {
		return this.#isHorizontalFlip;
	}

	//==============================================================================
	// 이미지 뒤집기 여부 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 위아래로 뒤집었으면 참.
	 */
	isVerticalFlip() {
		return this.#isVerticalFlip;
	}

	//==============================================================================
	// 이미지 뒤집히는 값 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 뒤집기 배율. (뒤집은 축은 -1, 아니면 1, 새 벡터)
	 */
	getFlip() {
		const isHorizontalFlip = this.isHorizontalFlip();
		const isVerticalFlip = this.isVerticalFlip();

		if (isHorizontalFlip) {
			if (isVerticalFlip) {
				return Vector2.create(-1, -1);
			}
			else {
				return Vector2.create(-1, 1);
			}
		}
		else {
			if (isVerticalFlip) {
				return Vector2.create(1, -1);
			}
			else {
				return Vector2.create(1, 1);
			}
		}
	}
}
