import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  MessageEvent,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  Sse,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiGatewayTimeoutResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiRequestTimeoutResponse,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { map, Observable } from 'rxjs';
import { Public } from '../api-key.guard';
import { pkg } from '../config';
import { getHello } from '../motd';
import {
  catalog,
  describe,
  PARAM_GROUPS,
  resolveParam,
  toWrites,
} from './params';
import {
  BeepDto,
  ConfirmDto,
  DecodeDto,
  LedDto,
  LimitQueryDto,
  ParamsWriteDto,
  ParamWriteDto,
  RawCommandDto,
  ScannerStatusDto,
  ScanQueryDto,
  SuccessDto,
} from './scanner.dto';
import { CONTROL, ControlAction, ScannerService } from './scanner.service';

const ACTIONS = [...Object.keys(CONTROL), 'wakeup'];

@Controller()
@ApiSecurity('api-key')
@ApiUnauthorizedResponse({
  description: 'API_KEY is set and the request lacks it',
})
@ApiServiceUnavailableResponse({ description: 'Scanner not connected' })
export class ScannerController {
  constructor(private readonly scanner: ScannerService) {}

  // ------------------------------------------------------------ meta

  @Public()
  @Get()
  @ApiTags('meta')
  @ApiOperation({ summary: 'this shows service information' })
  info(@Ip() ip: string) {
    return { ...getHello(ip, pkg.version), scanner: this.scanner.status() };
  }

  @Public()
  @Get('health')
  @ApiTags('meta')
  @ApiOperation({
    summary: 'Health check, 503 while the scanner is disconnected',
  })
  @ApiOkResponse({ type: ScannerStatusDto })
  health() {
    const status = this.scanner.status();
    if (!status.connected) throw new ServiceUnavailableException(status);
    return status;
  }

  // ------------------------------------------------------------ scans

  @Post('scan')
  @HttpCode(200)
  @ApiTags('scans')
  @ApiOperation({
    summary: 'Trigger a scan and wait for the next barcode',
    description:
      'Starts a decode session (software trigger) and returns the next decode. In presentation mode a barcode held in front of the scanner also counts.',
  })
  @ApiOkResponse({ type: DecodeDto })
  @ApiRequestTimeoutResponse({ description: 'No barcode within the timeout' })
  @ApiConflictResponse({
    description: 'Another scan, snapshot or video is running',
  })
  scan(@Query() q: ScanQueryDto) {
    return this.scanner.scan(q.timeout);
  }

  @Get('scans')
  @ApiTags('scans')
  @ApiOperation({ summary: 'Recent decodes, newest first (in memory)' })
  @ApiOkResponse({ type: [DecodeDto] })
  recent(@Query() q: LimitQueryDto) {
    return this.scanner.recentScans(q.limit);
  }

  @Sse('scans/stream')
  @ApiTags('scans')
  @ApiOperation({
    summary: 'Live decodes as Server-Sent Events (event: decode)',
    description: 'EventSource cannot set headers: pass the API key as ?key=',
  })
  @ApiProduces('text/event-stream')
  stream(): Observable<MessageEvent> {
    return this.scanner.decodes$.pipe(
      map((d) => ({ type: 'decode', data: d })),
    );
  }

  // ------------------------------------------------------------ scanner

  @Get('scanner/status')
  @ApiTags('scanner')
  @ApiOperation({ summary: 'Connection state and identity (cached)' })
  @ApiOkResponse({ type: ScannerStatusDto })
  status() {
    return this.scanner.status();
  }

  @Get('scanner/info')
  @ApiTags('scanner')
  @ApiOperation({
    summary: 'Revision, model, serial, firmware and supported opcodes (live)',
  })
  deviceInfo() {
    return this.scanner.deviceInfo();
  }

  @Get('scanner/rsm/:attr')
  @ApiTags('scanner')
  @ApiOperation({
    summary: 'Read an RSM attribute',
    description:
      '533 model, 534 serial, 535 manufacture date, 614 first programmed, 20004 firmware, 10061 diagnostics',
  })
  rsm(@Param('attr', ParseIntPipe) attr: number) {
    return this.scanner.rsm(attr);
  }

  @Post('scanner/beep')
  @HttpCode(200)
  @ApiTags('scanner')
  @ApiOperation({ summary: 'Play a beep code' })
  @ApiOkResponse({ type: SuccessDto })
  beep(@Body() dto: BeepDto) {
    return this.scanner.beep(dto.code);
  }

  @Post('scanner/led/:state')
  @HttpCode(200)
  @ApiTags('scanner')
  @ApiOperation({ summary: 'Turn LEDs on or off' })
  @ApiParam({ name: 'state', enum: ['on', 'off'] })
  @ApiOkResponse({ type: SuccessDto })
  led(
    @Param('state', new ParseEnumPipe(['on', 'off'])) state: 'on' | 'off',
    @Body() dto: LedDto,
  ) {
    return this.scanner.led(state === 'on', dto.mask);
  }

  @Post('scanner/control/:action')
  @HttpCode(200)
  @ApiTags('scanner')
  @ApiOperation({
    summary: 'Aimer, illumination, scanning, decode session, queue and power',
    description:
      'session-start/stop trigger without waiting (use POST /scan to wait). scan-disable blocks all decoding until scan-enable. wakeup sends NUL after sleep.',
  })
  @ApiParam({ name: 'action', enum: ACTIONS })
  @ApiOkResponse({ type: SuccessDto })
  control(@Param('action', new ParseEnumPipe(ACTIONS)) action: ControlAction) {
    return this.scanner.control(action);
  }

  @Post('scanner/ssi-permanent')
  @HttpCode(200)
  @ApiTags('scanner')
  @ApiOperation({
    summary: 'Make "SSI over USB CDC" the stored host mode (ESC S)',
    description:
      'The service switches to SSI temporarily on every connect; this makes it survive power cycles.',
  })
  @ApiOkResponse({ type: SuccessDto })
  ssiPermanent() {
    return this.scanner.persistSsiMode();
  }

  @Post('scanner/factory-defaults')
  @HttpCode(200)
  @ApiTags('scanner')
  @ApiOperation({
    summary: 'Reset all parameters to factory defaults',
    description:
      'The scanner returns to its default host mode (USB keyboard), so this service loses it until SSI over USB CDC is set again (scan the programming barcode).',
  })
  @ApiOkResponse({ type: SuccessDto })
  factoryDefaults(@Body() dto: ConfirmDto) {
    return this.scanner.factoryDefaults(dto.confirm);
  }

  @Post('scanner/raw')
  @HttpCode(200)
  @ApiTags('scanner')
  @ApiOperation({
    summary: 'Send any SSI command and return the reply',
    description:
      'Length, source and checksum are added. Returns ACK, NAK or the reply packet.',
  })
  @ApiGatewayTimeoutResponse({ description: 'No reply' })
  raw(@Body() dto: RawCommandDto) {
    return this.scanner.raw(dto.op, dto.data, dto.status);
  }

  // ------------------------------------------------------------ params

  @Get('params/catalog')
  @ApiTags('params')
  @ApiOperation({
    summary: 'Parameter lookup table (no scanner access)',
    description: `Groups: ${PARAM_GROUPS.join(', ')}`,
  })
  @ApiQuery({ name: 'group', required: false, enum: PARAM_GROUPS })
  catalog(@Query('group') group?: string) {
    return catalog(group);
  }

  @Get('params')
  @ApiTags('params')
  @ApiOperation({
    summary: 'Read parameters from the scanner, explained',
    description:
      'Without group: every parameter the scanner reports. With group: that group from the catalog.',
  })
  @ApiQuery({ name: 'group', required: false, enum: PARAM_GROUPS })
  async params(@Query('group') group?: string) {
    const nums = group ? catalog(group).map((p) => p.num) : undefined;
    return (await this.scanner.getParams(nums)).map(describe);
  }

  @Get('params/:key')
  @ApiTags('params')
  @ApiOperation({
    summary: 'Read one parameter by number or name (e.g. 8 or code-128)',
  })
  async param(@Param('key') key: string) {
    const num = resolveParam(key);
    const [v] = await this.scanner.getParams([num]);
    if (!v)
      throw new NotFoundException(`Scanner does not report parameter ${num}`);
    return describe(v);
  }

  @Put('params/:key')
  @ApiTags('params')
  @ApiOperation({
    summary: 'Write one parameter (temporary unless permanent: true)',
  })
  @ApiOkResponse({ type: SuccessDto })
  setParam(@Param('key') key: string, @Body() dto: ParamWriteDto) {
    return this.scanner.setParams(
      toWrites({ [key]: dto.value }),
      dto.permanent,
    );
  }

  @Patch('params')
  @ApiTags('params')
  @ApiOperation({ summary: 'Write several parameters at once' })
  @ApiOkResponse({ type: SuccessDto })
  setParams(@Body() dto: ParamsWriteDto) {
    return this.scanner.setParams(toWrites(dto.values), dto.permanent);
  }

  // ------------------------------------------------------------ imaging

  @Post('image/snapshot')
  @HttpCode(200)
  @ApiTags('imaging')
  @ApiOperation({
    summary: 'Capture an image',
    description:
      'Format follows the image-file-format parameter (304): JPEG, BMP or TIFF.',
  })
  @ApiProduces('image/jpeg', 'image/bmp', 'image/tiff')
  @ApiConflictResponse({ description: 'A scan or video is running' })
  async snapshot(@Res() res: Response) {
    const img = await this.scanner.snapshot();
    res
      .set({
        'content-type': img.mime,
        'x-image-width': String(img.width),
        'x-image-height': String(img.height),
        'x-image-bpp': String(img.bpp),
      })
      .send(img.data);
  }

  @Get('video')
  @ApiTags('imaging')
  @ApiOperation({
    summary:
      'Live video as MJPEG (multipart/x-mixed-replace), viewable in an <img>',
    description:
      'Video stops when the last viewer disconnects. Use ?key= for auth in an <img>.',
  })
  @ApiProduces('multipart/x-mixed-replace')
  @ApiConflictResponse({ description: 'A scan or snapshot is running' })
  async video(@Req() req: Request, @Res() res: Response) {
    const release = await this.scanner.startVideo();
    res.writeHead(200, {
      'content-type': 'multipart/x-mixed-replace; boundary=frame',
      'cache-control': 'no-store',
      connection: 'close',
    });
    const sub = this.scanner.frames$.subscribe((f) => {
      res.write(
        `--frame\r\ncontent-type: ${f.mime}\r\ncontent-length: ${f.data.length}\r\n\r\n`,
      );
      res.write(f.data);
      res.write('\r\n');
    });
    req.on('close', () => {
      sub.unsubscribe();
      void release();
    });
  }
}
