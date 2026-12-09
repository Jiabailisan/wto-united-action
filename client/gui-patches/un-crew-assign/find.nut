  function canAssignToCrew(country) {
    return getUnitCountry(this) == country && this.canUseByPlayer()
  }
