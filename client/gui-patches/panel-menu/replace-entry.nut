  UACT_PANEL = {
    text = @() "#mainmenu/unitedActionPanel"
    onClickFunc = @(_obj, _handler) openUrl("http://{{LOCAL_ENDPOINT}}/mods/jiabailisan.united-action/panel", false, false)
    isHidden = @(...) !isInMenu.get()
  }
  DEBUG_PS4_SHOP_DATA = {
