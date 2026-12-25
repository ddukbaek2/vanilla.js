//==============================================================================
// 포함 모듈 목록.
//==============================================================================
import { Object } from "../../base/object.js";


//==============================================================================
// 압축 그림. (CompressedTexture 를 풀지 않고 GPU 압축 꼴 그대로 2D 그림처럼 쓰는 그림, 유니티에서 텍스처 압축을 켠 스프라이트 자리)
// - CompressedTexture.getImage 가 준다. HTMLImageElement 나 캔버스처럼 width, height 가 있고 Sprite, UIImageView, ImageScroller, Animation, Frame 과
//   Graphic 의 그림 그리기(drawImage 와 그 형제들)가 그림으로 받는다. 틴트, 전역 알파, 자르기, 섞기, 조각, 나인 슬라이스가 보통 그림과 같게 걸린다.
// - 처음 그릴 때 밉맵 단계를 모두 올리고, 이 그림이 사라지면 텍스처도 사라진다. 조각 사각형은 보통 그림처럼 왼쪽 위가 원점이다.
// - 색은 화면 색(sRGB 값 그대로), 알파는 미리 곱한 것으로 읽는다.
// - 거르기는 이미지 스무딩 설정을 따르고, 밉맵 설정(Graphic.setImageMipmapEnabled)은 파일에 단계가 둘 이상일 때만 걸린다. (GPU 가 압축 꼴의 밉맵을 짓지 못한다)
// - 기기가 받지 않는 꼴이면 처음 그릴 때 한 번 알리고 그리지 않는다. (CompressedTexture.selectFormat 으로 받는 꼴의 파일을 고른다)
// - CPU 픽셀이 필요한 ShadowImage 와 브라우저 캔버스는 받지 않는다.
// - 러스트 판은 같은 것을 Image 로 준다. (Image::is_compressed_image 가 참)
//==============================================================================
/**
 * @example <caption>압축 텍스처를 스프라이트의 그림으로 쓰기</caption>
 * import { Engine, EngineConfiguration, Scene, Vector2, WorldNode, Sprite, CompressedTexture, CompressedTextureFormat } from "./build/vanilla.js";
 *
 * class MainScene extends Scene {
 * 	async load(engine) {
 * 		await super.load(engine);
 * 		const webGL2RenderingContext = engine.getGraphic().getWebGL2RenderingContext();
 * 		const format = CompressedTexture.selectFormat(webGL2RenderingContext, [CompressedTextureFormat.bc7, CompressedTextureFormat.astc4x4, CompressedTextureFormat.etc2Rgba8]);
 * 		const response = format !== null ? await fetch(`assets/panel.${format}.ktx2`) : null;
 * 		if (response === null || !response.ok) {
 * 			return;
 * 		}
 * 		const compressedTexture = await CompressedTexture.createFromBytes(new Uint8Array(await response.arrayBuffer()));
 * 		const spriteNode = new WorldNode();
 * 		spriteNode.setContentSize(Vector2.create(compressedTexture.getWidth(), compressedTexture.getHeight()));
 * 		spriteNode.setLocalPosition(Vector2.create(320, 180));
 * 		const sprite = spriteNode.addComponent(Sprite);
 * 		sprite.setImage(compressedTexture.getImage());
 * 		this.getRoot().addChild(spriteNode);
 * 	}
 * }
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
 * const engine = new Engine(engineConfiguration);
 * engine.run(new MainScene());
 */
export class CompressedImage extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { CompressedTexture } */ #compressedTexture;

	//==============================================================================
	// 생성. (CompressedTexture.getImage 가 하나 짓는다, 직접 짓지 않는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { CompressedTexture } compressedTexture 압축 텍스처.
	 */
	constructor(compressedTexture) {
		super();
		this.#compressedTexture = compressedTexture;
	}

	//==============================================================================
	// 너비. (픽셀)
	//==============================================================================
	/**
	 * @returns { number } 너비. (픽셀, 0 단계)
	 */
	get width() {
		return this.#compressedTexture.getWidth();
	}

	//==============================================================================
	// 높이. (픽셀)
	//==============================================================================
	/**
	 * @returns { number } 높이. (픽셀, 0 단계)
	 */
	get height() {
		return this.#compressedTexture.getHeight();
	}

	//==============================================================================
	// 그림이 보는 압축 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { CompressedTexture } 압축 텍스처.
	 */
	getCompressedTexture() {
		return this.#compressedTexture;
	}
}
